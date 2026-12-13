import { describe, expect, it } from 'vitest'

import { seedFromDate } from './dailyCalendar'
import { calendarThemeErrors, dailyChallengeLabel, planDailyCalendar, regleDuJour, themesFilePayload } from './dailyThemes'

// ─────────────────────────────────────────────────────────────────────────────
// LA SEMAINE DU DÉFI (décidée le 13/12/2026).
//
// Lundi, jeudi, samedi : un thème. Mardi, vendredi : En chaîne, sur une grille
// normale — « les grilles à thème restent pour les thèmes ». Mercredi, dimanche :
// une grille des ombres. Tant qu'il n'y a pas de grilles des ombres, ces deux
// jours-là restent à thème : le calendrier ne promet rien qu'il ne peut servir.
// ─────────────────────────────────────────────────────────────────────────────

const GENERIQUES = Array.from({ length: 12 }, (_, k) => `generique-${String(k + 1).padStart(2, '0')}`)
const OMBRES = Array.from({ length: 10 }, (_, k) => `ombres-7x8-${String(k + 1).padStart(2, '0')}`)
const THEMES = ['Animaux', 'Jardin', 'Mer', 'Nature', 'Cuisine', 'Justice', 'Maison', 'Couleurs'].flatMap(theme =>
  Array.from({ length: 5 }, (_, k) => ({ id: `${theme.toLowerCase()}-${k + 1}`, theme })))

const planifie = (ombresIds: string[], days = 56, from = '2026-12-14') =>
  planDailyCalendar({ genericIds: GENERIQUES, themedGrids: THEMES, preserved: [], from, days, pickWindow: 8, seedFromDate, semaine: true, ombresIds })

const catalogue = new Map<string, { theme?: string | null; dailyOnly?: boolean; ombres?: boolean }>([
  ...GENERIQUES.map(id => [id, {}] as const),
  ...OMBRES.map(id => [id, { ombres: true }] as const),
  ...THEMES.map(grille => [grille.id, { theme: grille.theme, dailyOnly: true }] as const),
])

describe('la règle de chaque jour', () => {
  it('suit les jours de la semaine, heure de Paris comprise dans la clé de jour', () => {
    // Lundi 14/12/2026 → dimanche 20/12/2026.
    expect(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'].map(regleDuJour))
      .toEqual([null, 'chaine', 'ombres', null, 'chaine', null, 'ombres'])
  })
})

describe('le calendrier de la semaine', () => {
  it('sert un thème, En chaîne sur une grille normale, ou une grille des ombres, selon le jour', () => {
    const { entries } = planifie(OMBRES)
    for (const entree of entries) {
      const regle = regleDuJour(entree.date)
      if (regle === 'chaine') expect([entree.regle, entree.theme, GENERIQUES.includes(entree.gridId)]).toEqual(['chaine', null, true])
      else if (regle === 'ombres') expect([entree.regle, entree.theme, OMBRES.includes(entree.gridId)]).toEqual(['ombres', null, true])
      else expect([entree.regle, typeof entree.theme]).toEqual([undefined, 'string'])
    }
    expect(calendarThemeErrors(entries, catalogue)).toEqual([])
  })

  it('sans grille des ombres, le mercredi et le dimanche restent à thème', () => {
    const { entries } = planifie([])
    const mercredi = entries.find(entree => entree.date === '2026-12-16')
    expect(mercredi?.regle).toBeUndefined()
    expect(typeof mercredi?.theme).toBe('string')
    expect(entries.some(entree => entree.regle === 'ombres')).toBe(false)
    expect(calendarThemeErrors(entries, catalogue)).toEqual([])
  })

  it('une grille des ombres ne revient qu’après un long écart, comme les jours génériques', () => {
    // La fenêtre de tirage prend parmi les 8 moins récemment servies : sur N grilles,
    // une grille ne revient pas avant N - 7 autres jours des ombres.
    const servies = planifie(OMBRES, 140).entries.filter(entree => entree.regle === 'ombres').map(entree => entree.gridId)
    const dernierRang = new Map<string, number>()
    let ecartMinimal = Number.POSITIVE_INFINITY
    servies.forEach((id, rang) => {
      const avant = dernierRang.get(id)
      if (avant !== undefined) ecartMinimal = Math.min(ecartMinimal, rang - avant)
      dernierRang.set(id, rang)
    })
    expect(servies.length).toBeGreaterThan(OMBRES.length)
    expect(ecartMinimal).toBeGreaterThanOrEqual(OMBRES.length - 7)
  })

  it('les contrôles refusent une grille des ombres hors de son jour, et un jour En chaîne à thème', () => {
    expect(calendarThemeErrors([{ date: '2026-12-15', gridId: OMBRES[0], theme: null }], catalogue)).toHaveLength(1)
    expect(calendarThemeErrors([{ date: '2026-12-16', gridId: GENERIQUES[0], theme: null, regle: 'ombres' }], catalogue)).toHaveLength(1)
    expect(calendarThemeErrors([{ date: '2026-12-15', gridId: 'animaux-1', theme: 'Animaux', regle: 'chaine' }], catalogue)).toHaveLength(1)
  })

  it('les jours En chaîne ne prennent que les grilles permises (sans les mots montrés en vidéo)', () => {
    const permises = GENERIQUES.slice(0, 3)
    const { entries } = planDailyCalendar({ genericIds: GENERIQUES, chaineIds: permises, themedGrids: THEMES, preserved: [], from: '2026-12-14', days: 56, pickWindow: 8, seedFromDate, semaine: true, ombresIds: OMBRES })
    const enChaine = entries.filter(entree => entree.regle === 'chaine')
    expect(enChaine.length).toBe(16)
    expect(enChaine.every(entree => permises.includes(entree.gridId))).toBe(true)
  })

  it('sans la semaine, rien ne change : chaque jour reste à thème', () => {
    const { entries } = planDailyCalendar({ genericIds: GENERIQUES, themedGrids: THEMES, preserved: [], from: '2026-12-14', days: 14, pickWindow: 8, seedFromDate })
    expect(entries.every(entree => entree.regle === undefined && entree.theme !== null)).toBe(true)
  })
})

describe('ce que voit le téléphone', () => {
  it('la table des thèmes porte la règle des jours, sans aucun identifiant de grille', () => {
    const table = themesFilePayload(planifie(OMBRES, 7).entries)
    expect(table.regles).toEqual({ '2026-12-15': 'chaine', '2026-12-16': 'ombres', '2026-12-18': 'chaine', '2026-12-20': 'ombres' })
    expect(JSON.stringify(table)).not.toMatch(/generique-|ombres-7x8-/)
  })

  it('une table sans semaine reste celle d’avant, octet pour octet', () => {
    expect(Object.keys(themesFilePayload([{ date: '2026-12-14', theme: 'Mer' }]))).toEqual(['schema', 'version', '_comment', 'themes'])
  })

  it('le chapeau de la carte dit la règle du jour', () => {
    expect(dailyChallengeLabel(null, 'chaine')).toBe('Défi du jour En chaîne')
    expect(dailyChallengeLabel(null, 'ombres')).toBe('Défi du jour des ombres')
    expect(dailyChallengeLabel('Mer')).toBe('Défi du jour à thème')
  })
})
