import { describe, expect, it } from 'vitest'
import { catalogThemeErrors } from './dailyThemes'
import { choixAccepte, choixCommun, grillesADefinitions, grillesPourLeChoix, lireChoixDeGrilles, PART_DES_OMBRES_EN_POURCENT, typeTire } from './grillesOmbres'

const GRILLES = [{ id: 'a' }, { id: 'b', ombres: false }, { id: 'c', ombres: true }, { id: 'd', ombres: true }]

describe('les cases « Ombres » et « Définitions »', () => {
  it('deux joueurs ne jouent ensemble que si leurs choix se recoupent', () => {
    expect(choixCommun('les-deux', 'ombres')).toBe('ombres')
    expect(choixCommun('definitions', 'les-deux')).toBe('definitions')
    expect(choixCommun('les-deux', 'les-deux')).toBe('les-deux')
    expect(choixCommun('ombres', 'ombres')).toBe('ombres')
    expect(choixCommun('ombres', 'definitions')).toBeNull()
  })

  it('un choix illisible ne sert que des définitions : un vieux client ne sait pas montrer les ombres', () => {
    for (const valeur of [undefined, null, '', 'OMBRES', 42, ['ombres']]) expect(lireChoixDeGrilles(valeur)).toBe('definitions')
    expect(lireChoixDeGrilles('les-deux')).toBe('les-deux')
  })

  it('le type tiré respecte le choix, et la part des ombres vaut 40 sur 100 graines', () => {
    expect(PART_DES_OMBRES_EN_POURCENT).toBe(40)
    expect(Array.from({ length: 100 }, (_, graine) => typeTire('les-deux', graine)).filter(type => type === 'ombres')).toHaveLength(40)
    expect(typeTire('ombres', 99)).toBe('ombres')
    expect(typeTire('definitions', 0)).toBe('definitions')
    expect(choixAccepte('les-deux', 'ombres') && choixAccepte('ombres', 'ombres') && !choixAccepte('definitions', 'ombres')).toBe(true)
  })

  it('un type sans grille laisse la place à l’autre : la partie a toujours une grille', () => {
    expect(grillesPourLeChoix(GRILLES, 'ombres', 0).map(grille => grille.id)).toEqual(['c', 'd'])
    expect(grillesPourLeChoix(GRILLES.slice(0, 2), 'ombres', 0).map(grille => grille.id)).toEqual(['a', 'b'])
    expect(grillesADefinitions(GRILLES).map(grille => grille.id)).toEqual(['a', 'b'])
  })

  it('une grille des ombres ne porte ni thème ni réserve du défi', () => {
    expect(catalogThemeErrors([{ id: 'ombres-1', ombres: true }])).toEqual([])
    expect(catalogThemeErrors([{ id: 'ombres-2', ombres: true, theme: 'Animaux', dailyOnly: true }])).toHaveLength(1)
  })
})
