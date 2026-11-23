import { describe, expect, it } from 'vitest'
import type { MatchState } from './matches'
import { erreurDeSynchroAffichee, matchPollDelay } from './matchSyncPolicy'

function match(overrides: Partial<MatchState> = {}): MatchState {
  return {
    id: 'match-1', invitationId: null, mode: 'friend', pace: 'realtime', gridId: 'grid-1', difficulty: 'normal',
    playerIds: ['player', 'opponent'], bot: null, players: [], currentPlayerId: 'opponent', turnNumber: 2,
    turnStartedAt: new Date(1_000).toISOString(), turnEndsAt: new Date(46_000).toISOString(), board: {}, racks: {},
    scores: {}, productiveTurns: {}, inactivity: {}, hint: null, hintUsed: {}, rerollUsed: {}, lastTurn: null,
    status: 'active', winnerId: null, finishReason: null, createdAt: new Date(0).toISOString(), updatedAt: new Date(1_000).toISOString(),
    ...overrides,
  }
}

describe('matchPollDelay', () => {
  it('suspend complètement le polling lorsque la partie est masquée', () => {
    expect(matchPollDelay({ match: match(), playerId: 'player', visibility: 'hidden', realtimeConnected: true, unchangedPolls: 0, failureCount: 0, now: 2_000 })).toBe(-1)
  })

  it('utilise Realtime avec un filet de sécurité lent', () => {
    expect(matchPollDelay({ match: match(), playerId: 'player', visibility: 'visible', realtimeConnected: true, unchangedPolls: 0, failureCount: 0, now: 2_000 })).toBe(8_000)
  })

  it('reste plus réactif sans websocket et pendant la réflexion du bot', () => {
    expect(matchPollDelay({ match: match(), playerId: 'player', visibility: 'visible', realtimeConnected: false, unchangedPolls: 0, failureCount: 0, now: 2_000 })).toBe(2_000)
    const botMatch = match({ bot: { playerId: 'opponent', displayName: 'Camille', level: 4, avatarId: 'plume', frameId: 'cadre-ivoire' } })
    expect(matchPollDelay({ match: botMatch, playerId: 'player', visibility: 'visible', realtimeConnected: true, unchangedPolls: 0, failureCount: 0, now: 2_000 })).toBe(1_250)
  })

  describe('en duel en chaîne', () => {
    const CHAINE = { tour: 2, lettres: [], letterPoints: 0, wordBonuses: [], rackBonus: 0, scoreGained: 0 }
    const adversaire = { playerId: 'opponent', displayName: 'Camille', level: 4, avatarId: 'plume', frameId: 'cadre-ivoire' }
    const delai = (partie: MatchState, connecte: boolean, now = 2_000) => matchPollDelay({ match: partie, playerId: 'player', visibility: 'visible', realtimeConnected: connecte, unchangedPolls: 0, failureCount: 0, now })

    it('on vient voir sa prochaine lettre à son heure, pas toutes les 1,25 s pendant 30 s', () => {
      const partie = match({ chaine: CHAINE, bot: adversaire, nextCheckAt: new Date(5_000).toISOString() })
      expect(delai(partie, true)).toBe(3_250)
      expect(delai(partie, false)).toBe(3_250)
      expect(delai(partie, true, 4_900), 'jamais en rafale').toBe(1_250)
    })

    it('celui qui attend un humain garde son filet : les lettres passent par le temps réel', () => {
      const partie = match({ chaine: CHAINE, nextCheckAt: new Date(5_000).toISOString(), turnEndsAt: new Date(31_000).toISOString() })
      expect(delai(partie, true), 'et l’heure de rappel ne le fait pas sonder en rafale').toBe(8_000)
      expect(delai(partie, true, 6_000)).toBe(8_000)
      expect(delai(partie, false)).toBe(2_000)
    })

    it('celui qui joue n’a pas besoin de relire : chaque réponse lui donne tout', () => {
      const partie = match({ chaine: CHAINE, currentPlayerId: 'player', turnEndsAt: new Date(31_000).toISOString() })
      expect(delai(partie, true)).toBe(12_000)
      expect(delai(partie, false)).toBe(12_000)
    })
  })

  it('revient voir au plus tard à l’heure où le fantôme du propriétaire jouera, jamais en rafale', () => {
    const fantome = match({ mode: 'ranked', nextCheckAt: new Date(20_000).toISOString() })
    // Son coup est prévu à 20 s : on revient au plus tard à 20,25 s, et non
    // après un sondage qui pouvait laisser passer jusqu'à seize secondes.
    expect(matchPollDelay({ match: fantome, playerId: 'player', visibility: 'visible', realtimeConnected: true, unchangedPolls: 16, failureCount: 0, now: 6_000 })).toBe(14_250)
    // Le sondage ordinaire, s'il tombe avant, passe en premier : jamais plus lent qu'avant.
    expect(matchPollDelay({ match: fantome, playerId: 'player', visibility: 'visible', realtimeConnected: true, unchangedPolls: 0, failureCount: 0, now: 2_000 })).toBe(8_000)
    // Un coup qui tarde ne fait pas sonder toutes les 350 ms.
    expect(matchPollDelay({ match: fantome, playerId: 'player', visibility: 'visible', realtimeConnected: true, unchangedPolls: 0, failureCount: 0, now: 30_000 })).toBe(1_250)
    // À mon tour, l'heure du fantôme ne compte plus.
    expect(matchPollDelay({ match: { ...fantome, currentPlayerId: 'player' }, playerId: 'player', visibility: 'visible', realtimeConnected: true, unchangedPolls: 0, failureCount: 0, now: 2_000 })).toBe(12_000)
  })

  describe('l’heure redonnée à chaque lecture (05/11/2026)', () => {
    const attente = (autres: Partial<MatchState>, prochaineLecture: string | undefined, now: number, realtimeConnected = true) => matchPollDelay({ match: match(autres), playerId: 'player', visibility: 'visible', realtimeConnected, unchangedPolls: 4, failureCount: 0, prochaineLecture, now })

    it('on vient lire la prochaine lettre à son heure', () => {
      expect(attente({}, new Date(5_000).toISOString(), 2_000)).toBe(3_250)
    })

    it('jamais en rafale, même deux lettres de suite', () => {
      expect(attente({}, new Date(2_100).toISOString(), 2_000)).toBe(1_250)
    })

    it('elle passe avant l’heure de la partie, et un serveur sans elle ne change rien', () => {
      const partie = { nextCheckAt: new Date(20_000).toISOString() }
      expect(attente(partie, new Date(5_000).toISOString(), 2_000)).toBe(3_250)
      expect(attente(partie, undefined, 16_000)).toBe(4_250)
    })

    it('dépassée, on relit toutes les 1,25 s jusqu’au coup', () => {
      expect(attente({}, new Date(10_000).toISOString(), 30_000)).toBe(1_250)
    })

    it('le sondage ordinaire reste un maximum : le temps réel décroché, on lit quand même toutes les 2 s', () => {
      expect(attente({}, new Date(20_000).toISOString(), 2_000, false)).toBe(4_000)
    })

    it('ne compte ni à mon tour, ni en chaîne, ni face à un adversaire annoncé', () => {
      const heure = new Date(5_000).toISOString()
      expect(attente({ currentPlayerId: 'player' }, heure, 2_000)).toBe(14_000)
      const CHAINE = { tour: 2, lettres: [], letterPoints: 0, wordBonuses: [], rackBonus: 0, scoreGained: 0 }
      expect(attente({ chaine: CHAINE }, heure, 2_000)).toBe(10_000)
      expect(attente({ bot: { playerId: 'opponent', displayName: 'Camille', level: 4, avatarId: 'plume', frameId: 'cadre-ivoire' } }, heure, 2_000)).toBe(1_250)
    })
  })

  it('face à un humain, l’heure de rappel (la fin de son tour) ne change rien au sondage', () => {
    for (const now of [2_000, 40_000, 46_100, 50_000]) {
      for (const realtimeConnected of [true, false]) {
        const sans = matchPollDelay({ match: match(), playerId: 'player', visibility: 'visible', realtimeConnected, unchangedPolls: 3, failureCount: 0, now })
        const avec = matchPollDelay({ match: match({ nextCheckAt: new Date(46_000).toISOString() }), playerId: 'player', visibility: 'visible', realtimeConnected, unchangedPolls: 3, failureCount: 0, now })
        expect(avec).toBe(sans)
      }
    }
  })

  it('pendant la lecture, ne ralentit pas : l’autre peut jouer à tout instant (23/11/2026)', () => {
    const lecture = match({ turnNumber: 1, turnStartedAt: new Date(31_000).toISOString(), turnEndsAt: new Date(76_000).toISOString() })
    expect(matchPollDelay({ match: lecture, playerId: 'player', visibility: 'visible', realtimeConnected: false, unchangedPolls: 9, failureCount: 0, now: 10_000 })).toBe(2_000)
    // Une fois son tour lancé, le frein revient.
    expect(matchPollDelay({ match: lecture, playerId: 'player', visibility: 'visible', realtimeConnected: false, unchangedPolls: 9, failureCount: 0, now: 32_000 })).toBe(6_000)
  })

  it('se réveille près de la fin du tour et ralentit après des erreurs', () => {
    expect(matchPollDelay({ match: match(), playerId: 'player', visibility: 'visible', realtimeConnected: true, unchangedPolls: 0, failureCount: 0, now: 45_900 })).toBe(350)
    expect(matchPollDelay({ match: match(), playerId: 'player', visibility: 'visible', realtimeConnected: true, unchangedPolls: 0, failureCount: 3, now: 2_000 })).toBe(10_000)
  })
})

describe('le bandeau d’une actualisation ratée (13/10/2026)', () => {
  it('ne paraît pas au premier échec d’une partie déjà affichée', () => {
    expect(erreurDeSynchroAffichee(1, true)).toBe(false)
  })
  it('paraît au deuxième échec d’affilée', () => {
    expect(erreurDeSynchroAffichee(2, true)).toBe(true)
    expect(erreurDeSynchroAffichee(5, true)).toBe(true)
  })
  it('paraît tout de suite quand la partie n’a jamais pu être chargée', () => {
    expect(erreurDeSynchroAffichee(1, false)).toBe(true)
  })
})
