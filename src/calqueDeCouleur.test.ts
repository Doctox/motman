import { describe, expect, it } from 'vitest'

import { grids } from '../server/match/gridCatalog'
import { calqueDeCouleur, ID_DU_REMPLISSAGE, lireTransformation, morceauxDuDessin, pointsDuTrace } from './calqueDeCouleur'
import { dessinEnOmbre, dessinEnPartie, publicClueImage } from './publicClue'

// ─────────────────────────────────────────────────────────────────────────────
// L'OMBRE QUI SE REMPLIT (13/12/2026).
//
// Ce qui compte : un morceau tout entier au-dessus de la ligne ne part pas en
// couleur, et un morceau qui descend sous la ligne n'est jamais perdu. Les boîtes
// ont été confrontées le 13/12 au contour réel de chaque morceau, dans Chromium,
// sur les 317 dessins des grilles des ombres : aucune trop courte.
// ─────────────────────────────────────────────────────────────────────────────

const dessin = (corps: string, vue = '0 0 36 36') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vue}">${corps}</svg>`
const decoder = (asset: string) => {
  const [entete, donnees] = [asset.slice(0, asset.indexOf(',') + 1), asset.slice(asset.indexOf(',') + 1)]
  return /;base64/i.test(entete) ? new TextDecoder().decode(Uint8Array.from(atob(donnees), c => c.charCodeAt(0))) : decodeURIComponent(donnees)
}
const bas = (svg: string) => morceauxDuDessin(svg).map(morceau => morceau.boite && Math.round(morceau.boite.y1 * 100) / 100)

describe('le tracé', () => {
  it('lit les commandes relatives, les nombres collés et les drapeaux d’arc sans espace', () => {
    expect(pointsDuTrace('M1-2.5l.5.5h2v-3z')).toEqual([[1, -2.5], [1.5, -2], [3.5, -2], [3.5, -5]])
    // « a1 1 0 011 1 » : grand arc 0, sens 1, fin relative (1, 1).
    expect(() => pointsDuTrace('M0 0a1 1 0 011 1')).not.toThrow()
    expect(() => pointsDuTrace('M0 0 X3')).toThrow()
  })

  it('compte les points de contrôle et la bosse d’un arc', () => {
    // Une courbe dont le contrôle descend à y = 30 : la courbe n'y va pas, la boîte si (large, jamais courte).
    expect(bas(dessin('<path d="M0 10C10 30 20 30 30 10"/>'))).toEqual([30])
    // Un demi-cercle de rayon 5 qui part de (10, 10) vers (0, 10) en passant par le bas.
    expect(bas(dessin('<path d="M10 10a5 5 0 0 1-10 0"/>'))).toEqual([15])
  })
})

describe('les transformations', () => {
  it('se composent de gauche à droite', () => {
    const m = lireTransformation('translate(10 0) scale(2)')!
    expect(m).toEqual([2, 0, 0, 2, 10, 0])
    expect(lireTransformation('rotate(90 18 18)')!.map(valeur => Math.round(valeur * 1000) / 1000 + 0)).toEqual([0, 1, -1, 0, 36, 0])
  })

  it('une transformation illisible garde le morceau', () => {
    expect(lireTransformation('perspective(3)')).toBeNull()
    expect(bas(dessin('<g transform="perspective(3)"><circle cx="5" cy="2" r="1"/></g>'))).toEqual([null])
  })

  it('un groupe déplacé emporte ses morceaux', () => {
    expect(bas(dessin('<g transform="translate(0 20)"><rect x="0" y="0" width="4" height="4"/></g>'))).toEqual([24])
  })

  it('le trait déborde : le double de sa largeur en onglet, moins en arrondi', () => {
    expect(bas(dessin('<path stroke="#000" stroke-width="2" d="M0 10H30"/>'))).toEqual([14])
    expect(bas(dessin('<g stroke="#000" stroke-width="2" stroke-linejoin="round"><path d="M0 10H30"/></g>'))).toEqual([11.41])
  })
})

describe('le calque', () => {
  const soleil = dessin('<circle fill="#f5b400" cx="18" cy="26" r="6"/><rect fill="#ff0000" x="10" y="2" width="16" height="4"/><path fill="#00aa00" d="M0 30h36v6H0z"/>')

  it('ne garde que les morceaux qui descendent sous la ligne, coupés à la ligne', () => {
    // À 20 % : la ligne est à y = 28,8. Le sol (30-36) et le disque (20-32) y descendent, la barre (2-6) non.
    const calque = calqueDeCouleur(soleil, 0.2)
    expect(calque).toContain('#00aa00')
    expect(calque).toContain('#f5b400')
    expect(calque).not.toContain('#ff0000')
    expect(calque).toContain(`<clipPath id="${ID_DU_REMPLISSAGE}"><rect x="-36" y="28.8" width="108" height="43.2"/></clipPath>`)
    expect(calque).toContain(`<g clip-path="url(#${ID_DU_REMPLISSAGE})">`)
    expect(calqueDeCouleur(soleil, 0.1)).not.toContain('#f5b400')
    expect(calqueDeCouleur(soleil, 0.9)).toContain('#ff0000')
  })

  it('rien pour une part nulle ou un dessin sans cadre', () => {
    expect(calqueDeCouleur(soleil, 0)).toBe('')
    expect(calqueDeCouleur('<svg><circle r="3"/></svg>', 0.5)).toBe('')
  })

  it('ne touche pas aux définitions : dégradés, coupes et masques restent', () => {
    const avecDefs = dessin('<defs><clipPath id="c"><rect x="0" y="0" width="4" height="4"/></clipPath></defs><path clip-path="url(#c)" fill="#123456" d="M0 0h4v34H0z"/>')
    expect(calqueDeCouleur(avecDefs, 0.2)).toContain('<clipPath id="c"><rect x="0" y="0" width="4" height="4"/></clipPath>')
  })
})

describe('les dessins des grilles des ombres', () => {
  const ombres = grids.filter(grille => grille.ombres === true)
  const asset = (image: unknown) => (image as { asset?: string } | undefined)?.asset ?? ''
  const dessins = [...new Map(ombres.flatMap(grille => grille.words).filter(mot => asset(mot.image)).map(mot => [asset(mot.image), mot.answer])).entries()]

  it('chaque dessin donne un calque, de plus en plus fourni à mesure qu’il se remplit', () => {
    const fautifs: string[] = []
    for (const [asset, reponse] of dessins) {
      const morceaux = [20, 40, 60, 80].map(part => (decoder(dessinEnPartie(asset, reponse, part)).replace(/<clipPath[\s\S]*?<\/clipPath>/g, '').match(/<(path|circle|ellipse|rect|polygon|polyline|line|use|image)\b/g) ?? []).length)
      if (morceaux[3] === 0) fautifs.push(`${reponse} : rien en couleur à 80 %`)
      if (morceaux.some((n, rang) => rang > 0 && n < morceaux[rang - 1])) fautifs.push(`${reponse} : ${morceaux.join(' → ')}`)
    }
    expect(fautifs).toEqual([])
  })

  it('une image à demi remplie part avec son ombre, son calque et sa part', () => {
    // Un dessin écrit ici : en CI, le catalogue est une fixture sans grille des ombres.
    const asset = `data:image/svg+xml;utf8,${encodeURIComponent(dessin('<circle fill="#f5b400" cx="18" cy="26" r="6"/><rect fill="#ff0000" x="10" y="2" width="16" height="4"/>'))}`
    const reponse = 'SOLEIL'
    const image = publicClueImage({ asset, alt: 'un objet' }, reponse, true, 40)
    expect(image?.asset).toBe(dessinEnOmbre(asset, reponse))
    expect(image?.couleur).toBe(dessinEnPartie(asset, reponse, 40))
    expect(image?.remplissage).toBe(40)
    expect(decoder(image?.couleur ?? '')).toContain('<circle')
    expect(decoder(image?.couleur ?? '')).not.toContain('<rect fill="#ff0000"')
    expect(publicClueImage({ asset, alt: 'un objet' }, reponse, true, 0)?.couleur).toBeUndefined()
  })
})
