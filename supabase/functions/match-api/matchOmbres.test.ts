import { cleDeGrille, remplissageDesImages, publicGrid, ruleGrid } from './matchGrid.ts'
import type { CatalogGrid } from './matchModel.ts'
import { ALT_DE_L_OMBRE } from '../../../src/publicClue.ts'

// ─────────────────────────────────────────────────────────────────────────────
// LES GRILLES DES OMBRES, CÔTÉ SERVEUR (13/12/2026).
//
// Ce qui compte : la couleur d'une image ne part pas avant son heure, les images se
// remplissent de 20 % par tour, une de plus commence à chaque tour, dans un ordre tiré
// de la partie (le même pour les deux joueurs), un mot trouvé se montre aussitôt, et
// tout se montre à la fin.
//
// Lancer : npm run test:functions
// ─────────────────────────────────────────────────────────────────────────────

function verifie(condition: boolean, quoi: string): void {
  if (!condition) throw new Error(quoi)
}

const COULEURS = ['#ff0000', '#00aa00', '#0000ff', '#ffcc00', '#aa00aa', '#00cccc']
const dessin = (couleur: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><circle cx="18" cy="18" r="16" fill="${couleur}"/><path d="M8 8h20v4H8z" style="fill:${couleur};opacity:.5"/></svg>`)}`

// Le peigne des ombres : trois mots en ligne, trois en colonne.
const MOTS: CatalogGrid['words'] = [
  ...[1, 3, 5].map((ligne, rang) => ({
    answer: 'ABCDEF', direction: 'across' as const, clueCell: [ligne, 0],
    cells: [1, 2, 3, 4, 5, 6].map(colonne => [ligne, colonne]),
    image: { asset: dessin(COULEURS[rang]), alt: `objet ${rang}` },
  })),
  ...[2, 4, 6].map((colonne, rang) => ({
    answer: 'GHIJKLM', direction: 'down' as const, clueCell: [0, colonne],
    cells: [1, 2, 3, 4, 5, 6, 7].map(ligne => [ligne, colonne]),
    image: { asset: dessin(COULEURS[rang + 3]), alt: `chose ${rang}` },
  })),
]
const GRILLE: CatalogGrid = {
  id: 'ombres-7x8-essai', columns: 7, rows: 8, ombres: true,
  clueCells: [[1, 0], [3, 0], [5, 0], [0, 2], [0, 4], [0, 6]],
  blockedCells: [[0, 0], [0, 1], [0, 3], [0, 5], [2, 0], [4, 0], [6, 0], [7, 0]],
  words: MOTS,
}
const ids = ruleGrid(GRILLE).words.map(mot => String(mot.id))
const partie = (tour: number, extra: Partial<{ id: string; finie: boolean; board: Record<string, { letter: string; playerId: string }> }> = {}) =>
  ({ id: 'partie-1', turnNumber: tour, finie: false, board: {}, ...extra })

const enClair = (grille: ReturnType<typeof publicGrid>) => decodeURIComponent(JSON.stringify(grille))
const entrees = (grille: ReturnType<typeof publicGrid>) => grille.cells.flatMap(cellule => (cellule.entries as Array<{ wordId: string; image?: { asset: string; alt: string; ombre?: true } }> | undefined) ?? [])

Deno.test('sans tour joué, aucune couleur ne quitte le serveur, ni la description', () => {
  const grille = publicGrid(GRILLE, remplissageDesImages(GRILLE, partie(1)))
  const texte = enClair(grille).toLowerCase()
  for (const couleur of COULEURS) verifie(!texte.includes(couleur), `la couleur ${couleur} est partie`)
  verifie(!texte.includes('objet') && !texte.includes('chose'), 'une description est partie avec l’ombre')
  verifie(entrees(grille).every(entree => entree.image?.ombre === true && entree.image.alt === ALT_DE_L_OMBRE), 'une image n’est pas une ombre')
  verifie(!texte.includes('opacity:.5'), 'un calque à demi transparent laisserait voir l’intérieur')
  verifie((grille as { ombres?: boolean }).ombres === true, 'le téléphone ne sait pas que c’est une grille des ombres')
})

Deno.test('par défaut, une grille des ombres ne part qu’en ombres', () => {
  // Un appel qui oublierait la partie ne doit rien laisser fuir.
  const texte = enClair(publicGrid(GRILLE)).toLowerCase()
  for (const couleur of COULEURS) verifie(!texte.includes(couleur), `la couleur ${couleur} est partie sans tour`)
})

Deno.test('chaque tour, une image de plus commence à se remplir et les autres gagnent 20 %', () => {
  let avant = new Map<string, number>()
  for (let tour = 1; tour <= 12; tour += 1) {
    const remplissage = remplissageDesImages(GRILLE, partie(tour))
    verifie(remplissage !== 'tout', `tour ${tour} : tout est montré avant la fin`)
    const parts = [...(remplissage as ReadonlyMap<string, number>).values()].sort((gauche, droite) => droite - gauche)
    const attendu = Array.from({ length: 6 }, (_, rang) => Math.min(100, 20 * (tour - 1 - rang))).filter(part => part > 0)
    verifie(parts.join() === attendu.join(), `tour ${tour} : ${parts.join()} au lieu de ${attendu.join()}`)
    // Une image ne perd jamais de couleur.
    for (const [id, part] of avant) verifie(((remplissage as ReadonlyMap<string, number>).get(id) ?? 0) >= part, `tour ${tour} : une image a perdu de la couleur`)
    avant = new Map(remplissage as ReadonlyMap<string, number>)
  }
  verifie([...avant.values()].every(part => part === 100) && avant.size === 6, 'au 12e tour, toutes ne sont pas en couleur')
  verifie(remplissageDesImages(GRILLE, partie(2, { finie: true })) === 'tout', 'la partie finie ne montre pas tout')
})

Deno.test('une image entamée ne part qu’en ombre et en morceaux de couleur sous la ligne', () => {
  const remplissage = remplissageDesImages(GRILLE, partie(2)) as ReadonlyMap<string, number>
  const [[entamee, part]] = [...remplissage]
  verifie(part === 20, `la première image commence à ${part} %`)
  const grille = publicGrid(GRILLE, remplissage)
  for (const entree of entrees(grille)) {
    const image = entree.image as { ombre?: true; couleur?: string; remplissage?: number; alt: string } | undefined
    verifie(image?.ombre === true && image.alt === ALT_DE_L_OMBRE, 'une image est partie sans son ombre')
    if (entree.wordId !== entamee) { verifie(!image?.couleur, 'une image pas encore commencée a envoyé de la couleur'); continue }
    verifie(image?.remplissage === 20, 'la part de l’image entamée n’est pas envoyée')
    const calque = decodeURIComponent(image?.couleur ?? '')
    // Le disque descend sous la ligne (à 80 % de la hauteur) ; la barre du haut, non.
    verifie(calque.includes('<circle'), 'le morceau sous la ligne n’est pas parti')
    verifie(!calque.includes('M8 8h20v4H8z'), 'un morceau tout entier au-dessus de la ligne est parti en couleur')
    verifie(calque.includes('clip-path="url(#motman-remplissage)"'), 'le calque n’est pas coupé à la ligne')
  }
  const visibles = COULEURS.filter(couleur => enClair(grille).toLowerCase().includes(couleur))
  verifie(visibles.length === 1, `${visibles.length} couleurs parties pour une seule image entamée`)
})

Deno.test('une image remplie part en couleur, sans ombre', () => {
  const remplissage = remplissageDesImages(GRILLE, partie(7)) as ReadonlyMap<string, number>
  const pleine = [...remplissage].find(([, part]) => part === 100)![0]
  const entree = entrees(publicGrid(GRILLE, remplissage)).find(candidate => candidate.wordId === pleine)
  verifie(!entree?.image?.ombre && entree?.image?.alt !== ALT_DE_L_OMBRE, 'l’image remplie est restée une ombre')
})

Deno.test('l’ordre est tiré de la partie, pas de la grille', () => {
  // Les deux joueurs lisent la même partie : même ordre. D'une partie à l'autre, il change.
  const premiere = (id: string) => [...(remplissageDesImages(GRILLE, partie(2, { id })) as ReadonlyMap<string, number>).keys()][0]
  const premiers = new Set(Array.from({ length: 30 }, (_, k) => premiere(`partie-${k}`)))
  verifie(premiers.size >= 4, `trente parties n’ouvrent que sur ${premiers.size} image(s)`)
  const une = JSON.stringify([...(remplissageDesImages(GRILLE, partie(4, { id: 'meme' })) as ReadonlyMap<string, number>)])
  const autre = JSON.stringify([...(remplissageDesImages(GRILLE, partie(4, { id: 'meme' })) as ReadonlyMap<string, number>)])
  verifie(une === autre, 'la même partie donne deux ordres')
})

Deno.test('un mot trouvé se montre en couleur tout de suite', () => {
  const premierMot = ruleGrid(GRILLE).words[0]
  const board = Object.fromEntries((premierMot.cells ?? []).map(([ligne, colonne]) => [String(ligne * 7 + colonne), { letter: 'A', playerId: 'x' }]))
  const remplissage = remplissageDesImages(GRILLE, partie(1, { board })) as ReadonlyMap<string, number>
  verifie(remplissage.size === 1 && remplissage.get(ids[0]) === 100, 'le mot trouvé est resté dans l’ombre')
})

Deno.test('la clé de la grille change à chaque tour où une image se remplit, plus après', () => {
  const cles = Array.from({ length: 12 }, (_, rang) => cleDeGrille(GRILLE, remplissageDesImages(GRILLE, partie(rang + 1))))
  verifie(new Set(cles.slice(0, 11)).size === 11, `clés : ${cles.join(', ')}`)
  verifie(cles[11] === cles[10], 'la grille se renvoie alors que rien n’a changé')
  verifie(cleDeGrille(GRILLE, 'tout') !== cles[2], 'la fin de partie garde la clé d’avant')
})

Deno.test('une grille ordinaire ne change pas', () => {
  const ordinaire: CatalogGrid = { ...GRILLE, id: 'ordinaire', ombres: undefined }
  const grille = publicGrid(ordinaire)
  verifie(entrees(grille).every(entree => !entree.image?.ombre), 'une grille ordinaire a reçu des ombres')
  verifie((grille as { ombres?: boolean }).ombres === undefined, 'une grille ordinaire se dit des ombres')
})
