// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'

import { basculer, choixDuJoueur, GRILLES_DES_OMBRES_OUVERTES, retenirChoixDuJoueur } from './choixDuJoueur'
import { ChoixDesGrilles } from './menu/ChoixDesGrilles'

// ─────────────────────────────────────────────────────────────────────────────
// LES CASES « DÉFINITIONS » / « OMBRES » (13/12/2026).
//
// Ce qui compte : une case reste toujours cochée, le choix survit à la fermeture
// de l'app, et tant que les grilles des ombres ne sont pas là, personne n'en voit
// les cases ni n'en demande au serveur.
// ─────────────────────────────────────────────────────────────────────────────

beforeEach(() => localStorage.clear())

describe('le choix du joueur', () => {
  it('les grilles des ombres sont ouvertes depuis le premier lot (13/12/2026)', () => {
    expect(GRILLES_DES_OMBRES_OUVERTES).toBe(true)
  })

  it('fermées, la recherche ne demande que des définitions', () => {
    retenirChoixDuJoueur('ombres')
    expect(choixDuJoueur(false)).toBe('definitions')
  })

  it('ouvertes : les deux cases au premier lancement, puis ce qu’il a retenu', () => {
    expect(choixDuJoueur(true)).toBe('les-deux')
    retenirChoixDuJoueur('ombres')
    expect(choixDuJoueur(true)).toBe('ombres')
    localStorage.setItem('motman-choix-grilles', 'n’importe quoi')
    expect(choixDuJoueur(true)).toBe('les-deux')
  })

  it('la dernière case cochée ne se décoche pas', () => {
    expect(basculer('les-deux', 'ombres')).toBe('definitions')
    expect(basculer('les-deux', 'definitions')).toBe('ombres')
    expect(basculer('definitions', 'definitions')).toBe('definitions')
    expect(basculer('ombres', 'ombres')).toBe('ombres')
    expect(basculer('definitions', 'ombres')).toBe('les-deux')
  })
})

describe('les cases à l’écran', () => {
  function monte(ouvertes: boolean) {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const hote = document.createElement('div')
    document.body.append(hote)
    const racine = createRoot(hote)
    act(() => racine.render(createElement(ChoixDesGrilles, { ouvertes })))
    return { hote, demonte: () => act(() => racine.unmount()) }
  }
  const cases = (hote: HTMLElement) => [...hote.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')]
  const cochees = (hote: HTMLElement) => cases(hote).map(bouton => bouton.getAttribute('aria-checked'))

  it('fermées, rien ne s’affiche', () => {
    const { hote, demonte } = monte(false)
    expect(hote.innerHTML).toBe('')
    demonte()
  })

  it('ouvertes : deux cases cochées, un appui en décoche une, la dernière tient, le choix est retenu', () => {
    const { hote, demonte } = monte(true)
    expect(cases(hote).map(bouton => bouton.textContent)).toEqual(['DéfinitionsDes mots et des dessins', 'OmbresDes images à deviner'])
    expect(cochees(hote)).toEqual(['true', 'true'])
    act(() => cases(hote)[0].click())
    expect(cochees(hote)).toEqual(['false', 'true'])
    expect(localStorage.getItem('motman-choix-grilles')).toBe('ombres')
    act(() => cases(hote)[1].click())
    expect(cochees(hote)).toEqual(['false', 'true'])
    demonte()
  })
})
