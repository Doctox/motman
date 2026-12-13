// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import { grids } from '../server/match/gridCatalog'
import { ImageDeLaDefinition } from './game/ImageDeLaDefinition'
import { ALT_DE_L_OMBRE, dessinEnOmbre, ENCRE_DES_OMBRES, ombrerSvg, publicClueImage } from './publicClue'

// ─────────────────────────────────────────────────────────────────────────────
// L'OMBRE D'UN DESSIN (grilles des ombres, 13/12/2026).
//
// Le serveur envoie un autre dessin, tout à l'encre de l'ombre. Le point qui
// compte : aucune couleur du dessin ne survit, sauf dans un masque, qui se lit à
// la luminance et dont le noircissement effacerait le dessin.
// ─────────────────────────────────────────────────────────────────────────────

const ENCRE = ENCRE_DES_OMBRES.toLowerCase()
/** Les couleurs qu'un SVG peint encore, hors masques. */
function couleursPeintes(svg: string): string[] {
  const horsMasques = svg.replace(/<mask\b[\s\S]*?<\/mask\s*>/gi, '')
  const trouvees = [
    ...[...horsMasques.matchAll(/\s(?:fill|stroke|stop-color|flood-color|lighting-color|color)\s*=\s*["']([^"']*)["']/gi)].map(m => m[1]),
    ...[...horsMasques.matchAll(/(?:^|[;{\s"'])(?:fill|stroke|stop-color|flood-color|color)\s*:\s*([^;}"'<]+)/gi)].map(m => m[1]),
  ]
  return trouvees.map(valeur => valeur.trim().toLowerCase()).filter(valeur => valeur !== 'none' && valeur !== 'transparent' && valeur !== ENCRE)
}
const decoder = (asset: string) => {
  const [entete, donnees] = [asset.slice(0, asset.indexOf(',') + 1), asset.slice(asset.indexOf(',') + 1)]
  return /;base64/i.test(entete) ? new TextDecoder().decode(Uint8Array.from(atob(donnees), c => c.charCodeAt(0))) : decodeURIComponent(donnees)
}

describe('l’ombre d’un SVG', () => {
  it('chaque couleur devient l’encre, en attribut comme en style, et « none » reste « none »', () => {
    const ombre = ombrerSvg('<svg viewBox="0 0 2 2"><style>.a{fill:#ff0000}</style><path class="a" d="M0 0h1v1z"/><path fill="#00ff00" stroke="none" d="M1 1h1v1z"/><rect style="fill:blue;stroke:red" width="1" height="1"/><linearGradient id="g"><stop stop-color="#abcdef"/></linearGradient><circle fill="url(#g)" r="1"/></svg>')
    expect(couleursPeintes(ombre)).toEqual([])
    expect(ombre).toContain('stroke="none"')
  })

  it('une ombre est pleine : pas de calque à demi transparent', () => {
    const ombre = ombrerSvg('<svg><path fill="#f00" opacity=".4" d="M0 0"/><path style="fill:#0f0;fill-opacity:0.3" d="M0 0"/><path fill="#00f" opacity="0" d="M0 0"/></svg>')
    expect(ombre).toContain('opacity="1"')
    expect(ombre).toContain('fill-opacity:1')
    // Ce qui était invisible le reste.
    expect(ombre).toContain('opacity="0"')
  })

  it('un tracé sans couleur prend l’encre de la racine, même dans une balise qui se ferme seule', () => {
    expect(ombrerSvg('<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>')).toContain(`<svg viewBox="0 0 1 1" fill="${ENCRE_DES_OMBRES}">`)
    expect(ombrerSvg('<svg fill="#ff0000"><path d="M0 0"/></svg>')).toBe(`<svg fill="${ENCRE_DES_OMBRES}"><path d="M0 0"/></svg>`)
  })

  it('un masque reste tel quel, une image matricielle part', () => {
    const ombre = ombrerSvg('<svg><mask id="m"><rect fill="#fff" width="1" height="1"/></mask><image href="data:image/png;base64,AAAA"/><path fill="#c00" mask="url(#m)" d="M0 0"/></svg>')
    expect(ombre).toContain('<mask id="m"><rect fill="#fff" width="1" height="1"/></mask>')
    expect(ombre).not.toContain('<image')
    expect(couleursPeintes(ombre)).toEqual([])
  })

  it('un dessin qui n’est pas un SVG ne part pas du tout, plutôt qu’en couleur', () => {
    expect(dessinEnOmbre('data:image/png;base64,AAAA', 'CHAT')).toBe('')
    expect(publicClueImage({ asset: 'https://exemple.test/chat.png', alt: 'un chat' }, 'CHAT', true)).toBeUndefined()
  })

  it('l’ombre part avec une description qui ne dit rien', () => {
    const image = publicClueImage({ asset: `data:image/svg+xml;utf8,${encodeURIComponent('<svg><circle fill="#f80" r="1"/></svg>')}`, alt: 'Une orange bien ronde' }, 'ORANGE', true)
    expect(image).toMatchObject({ alt: ALT_DE_L_OMBRE, ombre: true })
    expect(decoder(image!.asset)).not.toContain('#f80')
  })

  it('aucun dessin du catalogue ne garde une couleur dans son ombre', () => {
    const dessins = grids.flatMap(grille => grille.words.flatMap(mot => {
      const asset = (mot.image as { asset?: unknown } | undefined)?.asset
      return typeof asset === 'string' && asset.startsWith('data:image/svg+xml') ? [{ asset, reponse: mot.answer }] : []
    }))
    expect(dessins.length).toBeGreaterThan(0)
    const fautifs = dessins.filter(({ asset, reponse }) => {
      const ombre = dessinEnOmbre(asset, reponse)
      return !ombre || couleursPeintes(decoder(ombre)).length > 0
    })
    expect(fautifs.length).toBe(0)
  })
})

describe('l’image à l’écran', () => {
  type Image = { asset: string; alt: string; ombre?: true; couleur?: string; remplissage?: number }
  function monte(image: Image) {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const hote = document.createElement('div')
    document.body.append(hote)
    const racine = createRoot(hote)
    act(() => racine.render(createElement(ImageDeLaDefinition, { image })))
    return {
      hote,
      images: () => [...hote.querySelectorAll('img')].map(img => ({ classe: img.className, src: img.getAttribute('src'), style: img.getAttribute('style') ?? '' })),
      rerend: (suivante: Image) => act(() => racine.render(createElement(ImageDeLaDefinition, { image: suivante }))),
      finit: () => act(() => { hote.querySelector('.clue-image-couleur')?.dispatchEvent(new Event('animationend', { bubbles: true })) }),
      demonte: () => act(() => racine.unmount()),
    }
  }
  const ombre = { asset: 'data:image/svg+xml,ombre', alt: ALT_DE_L_OMBRE, ombre: true as const }
  const aDemi = (part: number) => ({ ...ombre, couleur: `data:image/svg+xml,calque-${part}`, remplissage: part })
  const couleur = { asset: 'data:image/svg+xml,couleur', alt: 'Un chat' }

  it('déjà en couleur à l’ouverture : aucun effet', () => {
    const { images, demonte } = monte(couleur)
    expect(images()).toEqual([{ classe: 'clue-image', src: 'data:image/svg+xml,couleur', style: '' }])
    demonte()
  })

  it('déjà à demi remplie à l’ouverture : le calque sur l’ombre, sans effet', () => {
    const { images, demonte } = monte(aDemi(40))
    expect(images().map(image => image.classe)).toEqual(['clue-image is-ombre', 'clue-image clue-image-couleur'])
    demonte()
  })

  it('à chaque tour, la couleur monte du niveau d’avant au nouveau, une fois', () => {
    const { images, rerend, finit, demonte } = monte(ombre)
    expect(images().map(image => image.classe)).toEqual(['clue-image is-ombre'])
    rerend(aDemi(20))
    expect(images()[1]).toEqual({ classe: 'clue-image clue-image-couleur se-remplit', src: 'data:image/svg+xml,calque-20', style: '--depuis: 100%; --jusqua: 80%;' })
    // Le chrono fait rendre le plateau sans cesse : l'effet ne doit pas s'interrompre.
    rerend(aDemi(20))
    expect(images()[1].classe).toBe('clue-image clue-image-couleur se-remplit')
    finit()
    expect(images()[1]).toEqual({ classe: 'clue-image clue-image-couleur', src: 'data:image/svg+xml,calque-20', style: '' })
    rerend(aDemi(40))
    expect(images()[1].style).toBe('--depuis: 80%; --jusqua: 60%;')
    demonte()
  })

  it('remplie, elle finit de monter sur son ombre, puis reste seule', () => {
    const { images, rerend, finit, demonte } = monte(aDemi(80))
    rerend(couleur)
    expect(images()).toEqual([
      { classe: 'clue-image is-ombre', src: 'data:image/svg+xml,ombre', style: '' },
      { classe: 'clue-image clue-image-couleur se-remplit est-pleine', src: 'data:image/svg+xml,couleur', style: '--depuis: 20%; --jusqua: 0%;' },
    ])
    finit()
    expect(images()).toEqual([{ classe: 'clue-image', src: 'data:image/svg+xml,couleur', style: '' }])
    demonte()
  })

  it('un mot trouvé d’un coup : sa couleur monte de tout en bas', () => {
    const { images, rerend, demonte } = monte(ombre)
    rerend(couleur)
    expect(images()[1].style).toBe('--depuis: 100%; --jusqua: 0%;')
    demonte()
  })
})
