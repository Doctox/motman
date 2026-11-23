import { nowIso, type MatchRow, type State } from './matchModel.ts'
import { couperLaLecture, estUnGeste, versionConnue } from './lectureCoupee.ts'

// ─────────────────────────────────────────────────────────────────────────────
// LE PREMIER GESTE COUPE LA LECTURE (23/11/2026).
//
// Lancer : npm run test:functions
// ─────────────────────────────────────────────────────────────────────────────

function egal(obtenu: unknown, attendu: unknown, quoi: string): void {
  const a = JSON.stringify(obtenu)
  const b = JSON.stringify(attendu)
  if (a !== b) throw new Error(`${quoi} — attendu ${b}, obtenu ${a}`)
}

const MOI = 'aaaaaaaa-0000-4000-8000-000000000001'
const LUI = 'bbbbbbbb-0000-4000-8000-000000000002'
// La partie est née à 0 : la lecture court jusqu'à 30 s, le tour jusqu'à 75 s.
const NAISSANCE = Date.parse('2026-11-23T12:00:00.000Z')
const DEBUT = NAISSANCE + 30_000
const FIN = DEBUT + 45_000
const VERSION = '2026-11-23T12:00:00.000000+00:00'

function partie(ligne: Partial<MatchRow> = {}, etat: Partial<State> = {}): MatchRow {
  return {
    id: 'match-lecture', mode: 'normal', pace: 'realtime', grid_id: 'grille', status: 'active',
    current_player_id: MOI, turn_number: 1,
    turn_started_at: new Date(DEBUT).toISOString(), turn_ends_at: new Date(FIN).toISOString(),
    winner_id: null, finish_reason: null, paused_at: null, pause_reason: null, paused_remaining_ms: null,
    ranked_ready_session_id: null, created_at: nowIso(), updated_at: VERSION,
    state: {
      invitationId: null, difficulty: 'normal', playerIds: [MOI, LUI], bot: null, board: {},
      racks: { [MOI]: ['A', 'B', 'C', 'D', 'E'], [LUI]: ['F', 'G', 'H', 'I', 'J'] },
      scores: {}, productiveTurns: {}, inactivity: {}, rackCompletions: {},
      hint: null, hintUsed: {}, rerollUsed: {}, lastTurn: null,
      ...etat,
    },
    ...ligne,
  }
}

Deno.test('le premier geste pendant la lecture lance le tour, chrono plein', () => {
  const ligne = partie()
  const geste = NAISSANCE + 4_000
  egal(couperLaLecture(ligne, MOI, geste), true, 'la lecture est coupée')
  egal(ligne.turn_started_at, new Date(geste).toISOString(), 'le tour commence au geste')
  egal(Date.parse(ligne.turn_ends_at) - geste, 45_000, 'et dure ses 45 s')
  egal(ligne.state.lectureCoupee, { avant: VERSION }, 'la version d’avant est gardée')
  // Un second geste ne la recoupe pas : le tour a déjà commencé.
  egal(couperLaLecture(ligne, MOI, geste + 1_000), false, 'une seule coupure')
})

Deno.test('partout : classée, En chaîne, défi du jour', () => {
  for (const [quoi, ligne] of [
    ['classée', partie({ mode: 'ranked' })],
    ['défi du jour', partie({ mode: 'solo' }, { isDaily: true })],
    ['En chaîne, 30 s', partie({ turn_ends_at: new Date(DEBUT + 30_000).toISOString() }, { chaine: { tour: 1, lettres: [] } as unknown as State['chaine'] })],
  ] as const) {
    const avant = Date.parse(ligne.turn_ends_at) - Date.parse(ligne.turn_started_at)
    egal(couperLaLecture(ligne, MOI, NAISSANCE + 2_000), true, quoi)
    egal(Date.parse(ligne.turn_ends_at) - Date.parse(ligne.turn_started_at), avant, `${quoi} : la durée du tour ne change pas`)
  }
})

Deno.test('rien ne change hors de la lecture, ou pour un autre que le joueur au trait', () => {
  egal(couperLaLecture(partie(), LUI, NAISSANCE + 2_000), false, 'celui qui attend lit, il ne coupe rien')
  egal(couperLaLecture(partie(), MOI, DEBUT + 1), false, 'lecture déjà finie')
  egal(couperLaLecture(partie({ turn_number: 2 }), MOI, NAISSANCE + 2_000), false, 'un tour suivant')
  egal(couperLaLecture(partie({ pace: 'async' }), MOI, NAISSANCE + 2_000), false, 'temps illimité')
  egal(couperLaLecture(partie({ paused_at: nowIso() }), MOI, NAISSANCE + 2_000), false, 'partie en pause')
  egal(couperLaLecture(partie({ status: 'finished' }), MOI, NAISSANCE + 2_000), false, 'partie finie')
  const intacte = partie()
  couperLaLecture(intacte, LUI, NAISSANCE + 2_000)
  egal([intacte.turn_started_at, intacte.turn_ends_at, intacte.state.lectureCoupee], [new Date(DEBUT).toISOString(), new Date(FIN).toISOString(), undefined], 'la ligne est intacte')
})

Deno.test('un geste parti avant la réponse de « commencer » reste valable', () => {
  const ligne = partie()
  couperLaLecture(ligne, MOI, NAISSANCE + 2_000)
  ligne.updated_at = '2026-11-23T12:00:02.100000+00:00'
  egal(versionConnue(ligne, MOI, ligne.updated_at), true, 'la version à jour')
  egal(versionConnue(ligne, MOI, VERSION), true, 'la version d’avant la coupure')
  egal(versionConnue(ligne, LUI, VERSION), false, 'seulement pour le joueur au trait')
  egal(versionConnue({ ...ligne, turn_number: 2 }, MOI, VERSION), false, 'seulement au premier tour')
  egal(versionConnue(ligne, MOI, '2026-11-23T11:59:00.000000+00:00'), false, 'une version plus ancienne')
  egal(versionConnue(partie(), MOI, 'autre'), false, 'sans coupure, la règle d’avant')
})

Deno.test('les gestes du joueur, pas l’envoi automatique de fin de tour', () => {
  egal(['commencer', 'hint', 'reroll'].map(action => estUnGeste(action, false)), [true, true, true], 'commencer, indice, mélange')
  egal(estUnGeste('turn', false), true, 'une validation')
  egal(estUnGeste('turn', true), false, 'l’envoi automatique')
  egal(['present', 'draft', 'forfeit', 'match'].map(action => estUnGeste(action, false)), [false, false, false, false], 'le reste')
})
