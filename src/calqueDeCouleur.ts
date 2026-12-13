// ─────────────────────────────────────────────────────────────────────────────
// L'OMBRE QUI SE REMPLIT (13/12/2026, demandé par le propriétaire).
//
// Dans une grille des ombres, une image ne reprend plus sa couleur d'un coup :
// elle se remplit depuis le bas, 20 % par tour (match-api/matchGrid.ts). Le
// téléphone pose ce calque de couleur sur l'ombre (src/game/ImageDeLaDefinition).
//
// La couleur ne doit toujours pas quitter le serveur avant son heure. Un simple
// masque posé sur le dessin entier ne suffit pas : on l'enlève dans l'inspecteur
// et l'image est là, en couleur. Le calque ne garde donc QUE les morceaux du
// dessin qui descendent sous la ligne, et il les coupe à la ligne. Un morceau
// tout entier au-dessus de la ligne n'est pas envoyé. Ce qui reste visible en
// trichant : les couleurs des morceaux déjà entamés, dont la silhouette est déjà
// connue par l'ombre.
//
// La boîte d'un morceau est calculée large (points de contrôle des courbes, arcs
// élargis, trait compté double, transformations appliquées aux coins) : un
// morceau douteux est gardé plutôt que perdu. Ce qu'on ne sait pas mesurer (un
// `<use>`, une transformation illisible, un SVG imbriqué) est gardé aussi.
// ─────────────────────────────────────────────────────────────────────────────

type Matrice = readonly [number, number, number, number, number, number]
type Boite = { x0: number; y0: number; x1: number; y1: number }

const IDENTITE: Matrice = [1, 0, 0, 1, 0, 0]
const NOMBRE = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y
const NOMBRES = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g
/** Ce qui se dessine. Le reste (`g`, `defs`…) contient, ou ne se voit pas. */
const DESSINS = new Set(['path', 'circle', 'ellipse', 'rect', 'line', 'polygon', 'polyline', 'image', 'use', 'text', 'svg', 'foreignobject'])
/** Ce qui ne se dessine pas tel quel : on n'y touche pas. */
const NON_DESSINES = new Set(['defs', 'clippath', 'mask', 'symbol', 'pattern', 'marker', 'lineargradient', 'radialgradient', 'filter', 'style', 'title', 'desc', 'metadata'])
const BALISE = /<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
export const ID_DU_REMPLISSAGE = 'motman-remplissage'

/** `m × n` : `n` s'applique d'abord. */
function multiplier(m: Matrice, n: Matrice): Matrice {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

/** La transformation d'un élément. `null` : illisible, l'élément sera gardé. */
export function lireTransformation(texte: string | undefined): Matrice | null {
  if (texte === undefined || !texte.trim()) return IDENTITE
  let matrice = IDENTITE
  const reste = texte.replace(/([a-zA-Z]+)\s*\(([^)]*)\)/g, (_bloc, nom: string, arguments_: string) => {
    const n = [...arguments_.matchAll(NOMBRES)].map(trouve => Number(trouve[0]))
    const rad = (degres: number) => (degres * Math.PI) / 180
    let propre: Matrice | null = null
    switch (nom) {
      case 'matrix': if (n.length === 6) propre = [n[0], n[1], n[2], n[3], n[4], n[5]]; break
      case 'translate': if (n.length === 1 || n.length === 2) propre = [1, 0, 0, 1, n[0], n[1] ?? 0]; break
      case 'scale': if (n.length === 1 || n.length === 2) propre = [n[0], 0, 0, n[1] ?? n[0], 0, 0]; break
      case 'rotate': {
        if (n.length !== 1 && n.length !== 3) break
        const [cos, sin] = [Math.cos(rad(n[0])), Math.sin(rad(n[0]))]
        const [cx, cy] = [n[1] ?? 0, n[2] ?? 0]
        propre = multiplier(multiplier([1, 0, 0, 1, cx, cy], [cos, sin, -sin, cos, 0, 0]), [1, 0, 0, 1, -cx, -cy])
        break
      }
      case 'skewX': if (n.length === 1) propre = [1, 0, Math.tan(rad(n[0])), 1, 0, 0]; break
      case 'skewY': if (n.length === 1) propre = [1, Math.tan(rad(n[0])), 0, 1, 0, 0]; break
    }
    if (!propre) { matrice = [Number.NaN, 0, 0, 0, 0, 0]; return '' }
    matrice = multiplier(matrice, propre)
    return ''
  })
  if (reste.replace(/[\s,]/g, '') || matrice.some(valeur => !Number.isFinite(valeur))) return null
  return matrice
}

/**
 * La boîte d'un arc, en coins : ses deux bouts, et les points de son ellipse où il
 * touche le plus à gauche, à droite, en haut ou en bas, s'il passe par eux
 * (SVG 1.1, annexe F.6.5). Des rayons trop courts sont agrandis jusqu'à joindre les bouts.
 */
function extremesDeLArc(depart: [number, number], fin: [number, number], rx: number, ry: number, angle: number, grand: number, sens: number): Array<[number, number]> {
  if (rx === 0 || ry === 0 || (depart[0] === fin[0] && depart[1] === fin[1])) return [fin]
  const phi = (angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)]
  const dx = (depart[0] - fin[0]) / 2
  const dy = (depart[1] - fin[1]) / 2
  const x1 = cos * dx + sin * dy
  const y1 = -sin * dx + cos * dy
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda) }
  const signe = grand !== sens ? 1 : -1
  const facteur = signe * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1)))
  const cxp = (facteur * rx * y1) / ry
  const cyp = (facteur * -ry * x1) / rx
  const cx = cos * cxp - sin * cyp + (depart[0] + fin[0]) / 2
  const cy = sin * cxp + cos * cyp + (depart[1] + fin[1]) / 2
  const angleDe = (ux: number, uy: number) => Math.atan2(uy, ux)
  const debut = angleDe((x1 - cxp) / rx, (y1 - cyp) / ry)
  let balayage = angleDe((-x1 - cxp) / rx, (-y1 - cyp) / ry) - debut
  if (sens === 0 && balayage > 0) balayage -= 2 * Math.PI
  if (sens === 1 && balayage < 0) balayage += 2 * Math.PI
  const [bas, haut] = [Math.min(debut, debut + balayage), Math.max(debut, debut + balayage)]
  const surLEllipse = (t: number): [number, number] => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos]
  const points: Array<[number, number]> = [depart, fin]
  // Où x et y de l'ellipse atteignent leurs extrêmes.
  for (const base of [Math.atan2(-ry * sin, rx * cos), Math.atan2(ry * cos, rx * sin)]) {
    for (const demiTour of [0, Math.PI]) {
      for (let tour = -2; tour <= 2; tour += 1) {
        const t = base + demiTour + 2 * Math.PI * tour
        if (t >= bas - 1e-9 && t <= haut + 1e-9) points.push(surLEllipse(t))
      }
    }
  }
  // Les coins de la boîte de l'arc : un groupe tourné ne garde pas les extrêmes en place.
  const xs = points.map(([px]) => px)
  const ys = points.map(([, py]) => py)
  const [x0, x1_, y0, y1_] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  return [fin, [x0, y0], [x1_, y0], [x0, y1_], [x1_, y1_]]
}

/** Les points d'un tracé, contrôles des courbes compris : la courbe reste dans leur enveloppe. */
export function pointsDuTrace(d: string): Array<[number, number]> {
  const points: Array<[number, number]> = []
  let i = 0
  let [x, y, x0, y0] = [0, 0, 0, 0]
  let commande = ''
  let precedente = ''
  let controleC: [number, number] | null = null
  let controleQ: [number, number] | null = null
  const blancs = () => { while (i < d.length && /[\s,]/.test(d[i])) i += 1 }
  const nombre = (): number => {
    blancs()
    NOMBRE.lastIndex = i
    const trouve = NOMBRE.exec(d)
    if (!trouve) throw new Error(`tracé illisible à ${i}`)
    i = NOMBRE.lastIndex
    return Number(trouve[0])
  }
  const drapeau = (): number => {
    blancs()
    const c = d[i]
    if (c !== '0' && c !== '1') throw new Error(`drapeau d'arc illisible à ${i}`)
    i += 1
    return Number(c)
  }
  for (;;) {
    blancs()
    if (i >= d.length) break
    if (/[A-Za-z]/.test(d[i])) {
      commande = d[i]
      i += 1
      if (!'MmLlHhVvCcSsQqTtAaZz'.includes(commande)) throw new Error(`commande inconnue « ${commande} »`)
    } else if (!commande || commande === 'Z' || commande === 'z') {
      throw new Error(`nombre sans commande à ${i}`)
    }
    const relatif = commande === commande.toLowerCase()
    const point = (): [number, number] => {
      const px = nombre()
      const py = nombre()
      return relatif ? [x + px, y + py] : [px, py]
    }
    const haut = commande.toUpperCase()
    switch (haut) {
      case 'M': {
        ;[x, y] = point()
        ;[x0, y0] = [x, y]
        points.push([x, y])
        // Les paires suivantes sont des lignes.
        commande = relatif ? 'l' : 'L'
        break
      }
      case 'L': { ;[x, y] = point(); points.push([x, y]); break }
      case 'H': { const v = nombre(); x = relatif ? x + v : v; points.push([x, y]); break }
      case 'V': { const v = nombre(); y = relatif ? y + v : v; points.push([x, y]); break }
      case 'C': {
        const c1 = point(); const c2 = point(); const fin = point()
        points.push(c1, c2, fin)
        controleC = c2
        ;[x, y] = fin
        break
      }
      case 'S': {
        const c1: [number, number] = controleC && 'CS'.includes(precedente) ? [2 * x - controleC[0], 2 * y - controleC[1]] : [x, y]
        const c2 = point(); const fin = point()
        points.push(c1, c2, fin)
        controleC = c2
        ;[x, y] = fin
        break
      }
      case 'Q': {
        const c = point(); const fin = point()
        points.push(c, fin)
        controleQ = c
        ;[x, y] = fin
        break
      }
      case 'T': {
        const c: [number, number] = controleQ && 'QT'.includes(precedente) ? [2 * x - controleQ[0], 2 * y - controleQ[1]] : [x, y]
        const fin = point()
        points.push(c, fin)
        controleQ = c
        ;[x, y] = fin
        break
      }
      case 'A': {
        const rx = Math.abs(nombre()); const ry = Math.abs(nombre())
        const angle = nombre(); const grand = drapeau(); const sens = drapeau()
        const fin = point()
        points.push(...extremesDeLArc([x, y], fin, rx, ry, angle, grand, sens))
        ;[x, y] = fin
        break
      }
      case 'Z': { ;[x, y] = [x0, y0]; break }
    }
    precedente = haut
  }
  return points
}

function lireAttributs(texte: string): Record<string, string> {
  const attributs: Record<string, string> = {}
  for (const [, nom, , doubles, simples] of texte.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attributs[nom] = doubles ?? simples ?? ''
  return attributs
}

function lireStyle(style: string | undefined): Record<string, string> {
  const declarations: Record<string, string> = {}
  for (const morceau of (style ?? '').split(';')) {
    const [nom, ...valeur] = morceau.split(':')
    if (nom && valeur.length) declarations[nom.trim().toLowerCase()] = valeur.join(':').trim()
  }
  return declarations
}

/** Un nombre d'attribut sans unité relative : `null` pour un pourcentage ou rien de lisible. */
function longueur(valeur: string | undefined, defaut?: number): number | null {
  if (valeur === undefined) return defaut ?? null
  if (/%|em|ex|vw|vh/i.test(valeur)) return null
  const n = Number.parseFloat(valeur)
  return Number.isFinite(n) ? n : null
}

type Trait = { actif: boolean; largeur: number; pointu: boolean }

function traitDe(attributs: Record<string, string>, style: Record<string, string>, parent: Trait): Trait {
  const couleur = attributs.stroke ?? style.stroke
  const largeur = longueur(attributs['stroke-width'] ?? style['stroke-width'])
  const jointure = attributs['stroke-linejoin'] ?? style['stroke-linejoin']
  return {
    actif: couleur === undefined ? parent.actif : !/^\s*(none|transparent)\s*$/i.test(couleur),
    largeur: largeur ?? parent.largeur,
    // Un angle en onglet (le défaut) peut pointer jusqu'à deux largeurs.
    pointu: jointure === undefined ? parent.pointu : !/^\s*(round|bevel)\s*$/i.test(jointure),
  }
}

/** La boîte d'un élément dans le repère du dessin. `null` : on ne sait pas la mesurer. */
function boiteDe(nom: string, a: Record<string, string>, matrice: Matrice, trait: Trait): Boite | null {
  let points: Array<[number, number]> = []
  switch (nom) {
    case 'path': {
      if (!a.d) return null
      try { points = pointsDuTrace(a.d) } catch { return null }
      break
    }
    case 'circle': case 'ellipse': {
      const cx = longueur(a.cx, 0); const cy = longueur(a.cy, 0)
      const rx = nom === 'circle' ? longueur(a.r, 0) : longueur(a.rx, 0)
      const ry = nom === 'circle' ? rx : longueur(a.ry, 0)
      if (cx === null || cy === null || rx === null || ry === null) return null
      points = [[cx - rx, cy - ry], [cx + rx, cy - ry], [cx - rx, cy + ry], [cx + rx, cy + ry]]
      break
    }
    case 'rect': case 'image': {
      const x = longueur(a.x, 0); const y = longueur(a.y, 0)
      const l = longueur(a.width); const h = longueur(a.height)
      if (x === null || y === null || l === null || h === null) return null
      points = [[x, y], [x + l, y], [x, y + h], [x + l, y + h]]
      break
    }
    case 'line': {
      const v = [a.x1, a.y1, a.x2, a.y2].map(valeur => longueur(valeur, 0))
      if (v.some(valeur => valeur === null)) return null
      points = [[v[0]!, v[1]!], [v[2]!, v[3]!]]
      break
    }
    case 'polygon': case 'polyline': {
      const n = [...(a.points ?? '').matchAll(NOMBRES)].map(trouve => Number(trouve[0]))
      if (n.length < 2) return null
      for (let k = 0; k + 1 < n.length; k += 2) points.push([n[k], n[k + 1]])
      break
    }
    default: return null
  }
  if (!points.length) return null
  const [ma, mb, mc, md, me, mf] = matrice
  const transformes = points.map(([px, py]) => [ma * px + mc * py + me, mb * px + md * py + mf] as const)
  // Le trait déborde de la moitié de sa largeur, d'un peu plus en diagonale (bout carré),
  // et d'un angle en onglet jusqu'à deux largeurs.
  const echelle = Math.max(Math.hypot(ma, mb), Math.hypot(mc, md))
  const debord = trait.actif ? trait.largeur * (trait.pointu ? 2 : Math.SQRT1_2) * echelle : 0
  return {
    x0: Math.min(...transformes.map(([px]) => px)) - debord,
    y0: Math.min(...transformes.map(([, py]) => py)) - debord,
    x1: Math.max(...transformes.map(([px]) => px)) + debord,
    y1: Math.max(...transformes.map(([, py]) => py)) + debord,
  }
}

/** Le cadre du dessin : `viewBox`, sinon largeur et hauteur. */
export function cadreDuDessin(svg: string): Boite | null {
  const racine = /<svg\b((?:[^>"']|"[^"]*"|'[^']*')*)>/i.exec(svg)
  if (!racine) return null
  const a = lireAttributs(racine[1])
  const vue = a.viewBox ?? a.viewbox
  if (vue) {
    const n = [...vue.matchAll(NOMBRES)].map(trouve => Number(trouve[0]))
    if (n.length === 4 && n[2] > 0 && n[3] > 0) return { x0: n[0], y0: n[1], x1: n[0] + n[2], y1: n[1] + n[3] }
    return null
  }
  const l = longueur(a.width); const h = longueur(a.height)
  return l && h && l > 0 && h > 0 ? { x0: 0, y0: 0, x1: l, y1: h } : null
}

export type Morceau = { nom: string; debut: number; fin: number; boite: Boite | null }

/**
 * Les morceaux qui se dessinent, dans l'ordre du document, avec leur boîte (`null` :
 * on ne sait pas la mesurer). Ce qui est à l'intérieur d'un morceau le suit.
 */
export function morceauxDuDessin(svg: string): Morceau[] {
  type Cadre = { nom: string; matrice: Matrice | null; trait: Trait; cache: boolean; morceau: Morceau | null; dansUnMorceau: boolean }
  const pile: Cadre[] = [{ nom: '#document', matrice: IDENTITE, trait: { actif: false, largeur: 1, pointu: true }, cache: false, morceau: null, dansUnMorceau: false }]
  const morceaux: Morceau[] = []
  let racineVue = false
  for (const trouve of svg.matchAll(BALISE)) {
    const [tout, fermeture, nomBrut, texteAttributs, auto] = trouve
    const nom = nomBrut.toLowerCase()
    const debut = trouve.index ?? 0
    const fin = debut + tout.length
    if (fermeture) {
      // On referme jusqu'à l'élément du même nom (un SVG mal fermé reste lisible).
      const rang = pile.map(cadre => cadre.nom).lastIndexOf(nom)
      if (rang <= 0) continue
      const ferme = pile.splice(rang)
      if (ferme[0].morceau) ferme[0].morceau.fin = fin
      continue
    }
    const parent = pile[pile.length - 1]
    const attributs = lireAttributs(texteAttributs)
    const style = lireStyle(attributs.style)
    const racine = nom === 'svg' && !racineVue
    if (racine) racineVue = true
    const propre = racine ? IDENTITE : style.transform !== undefined ? null : lireTransformation(attributs.transform)
    const matrice = parent.matrice && propre ? multiplier(parent.matrice, propre) : null
    const trait = traitDe(attributs, style, parent.trait)
    const cache = parent.cache || NON_DESSINES.has(nom)
    let morceau: Morceau | null = null
    if (!racine && !cache && !parent.dansUnMorceau && DESSINS.has(nom)) {
      morceau = { nom, debut, fin, boite: matrice ? boiteDe(nom, attributs, matrice, trait) : null }
      morceaux.push(morceau)
    }
    if (!auto) pile.push({ nom, matrice, trait, cache, morceau, dansUnMorceau: parent.dansUnMorceau || morceau !== null })
  }
  return morceaux
}

/**
 * Le calque de couleur d'un dessin rempli à `part` (0 à 1) depuis le bas : les morceaux
 * qui descendent sous la ligne, coupés à la ligne. Vide si le dessin ne se lit pas :
 * le téléphone garde alors l'ombre seule, rien ne part.
 */
export function calqueDeCouleur(svg: string, part: number): string {
  const cadre = cadreDuDessin(svg)
  if (!cadre || !(part > 0)) return ''
  const hauteur = cadre.y1 - cadre.y0
  const largeur = cadre.x1 - cadre.x0
  const ligne = cadre.y0 + hauteur * (1 - Math.min(1, part))
  // Tout entier au-dessus de la ligne : ce morceau ne part pas.
  const coupes = morceauxDuDessin(svg).filter(morceau => morceau.boite !== null && morceau.boite.y1 < ligne)
  let calque = svg
  for (const { debut, fin } of coupes.sort((gauche, droite) => droite.debut - gauche.debut)) calque = calque.slice(0, debut) + calque.slice(fin)
  const ouverture = /<svg\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(calque)
  const fermeture = calque.toLowerCase().lastIndexOf('</svg')
  if (!ouverture || ouverture[0].endsWith('/>') || fermeture < 0) return ''
  const apres = (ouverture.index ?? 0) + ouverture[0].length
  // La coupe déborde largement sur les côtés et vers le bas : seule la ligne compte.
  const arrondi = (valeur: number) => Math.round(valeur * 1000) / 1000
  const decoupe = `<defs><clipPath id="${ID_DU_REMPLISSAGE}"><rect x="${arrondi(cadre.x0 - largeur)}" y="${arrondi(ligne)}" width="${arrondi(3 * largeur)}" height="${arrondi(cadre.y1 - ligne + hauteur)}"/></clipPath></defs>`
  return `${calque.slice(0, apres)}${decoupe}<g clip-path="url(#${ID_DU_REMPLISSAGE})">${calque.slice(apres, fermeture)}</g>${calque.slice(fermeture)}`
}
