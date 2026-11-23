import { fantomeReflexionMs } from '../../../src/ghostOpponent.ts'
import { botTurnDelayMs } from './botDelay.ts'
import { nowIso, type CatalogGrid, type MatchRow, type State } from './matchModel.ts'
import { BROUILLON_MARGE_MS, brouillonRecevable, lettresDuBrouillon, lettresDuCoupPrepare, lettresEnDirect } from './matchDrafts.ts'
import { closeExpiredTurn } from './matchTurns.ts'

// ─────────────────────────────────────────────────────────────────────────────
// LES LETTRES POSÉES, AU FIL DU TOUR (16/10/2026).
//
// Le 16/10 au soir, l'envoi de fin de tour du propriétaire ne lui est jamais
// parvenu : ses lettres ont disparu, et le tour a compté comme une absence.
// Le brouillon reçu pendant le tour les sauve — sans jamais rien permettre de
// plus qu'un coup envoyé à temps.
//
// Lancer : npm run test:functions
// ─────────────────────────────────────────────────────────────────────────────

function egal(obtenu: unknown, attendu: unknown, quoi: string): void {
  const a = JSON.stringify(obtenu)
  const b = JSON.stringify(attendu)
  if (a !== b) throw new Error(`${quoi} — attendu ${b}, obtenu ${a}`)
}

const JOUEUR = 'aaaaaaaa-0000-4000-8000-000000000001'
const ADVERSAIRE = 'bbbbbbbb-0000-4000-8000-000000000002'

// « MOTIFS » sur la ligne du haut, la ligne du bas en définitions.
const GRILLE: CatalogGrid = {
  id: 'grille-test',
  columns: 6,
  rows: 2,
  clueCells: [0, 1, 2, 3, 4, 5].map(colonne => [1, colonne]),
  words: [{ answer: 'MOTIFS', direction: 'across', clueCell: [1, 0], cells: [0, 1, 2, 3, 4, 5].map(colonne => [0, colonne]) }],
}

const DEBUT = Date.parse('2026-10-16T20:25:47.500Z')
const FIN = DEBUT + 45_000

function partie(etat: Partial<State> = {}, ligne: Partial<MatchRow> = {}): MatchRow {
  return {
    id: 'match-0001', mode: 'ranked', pace: 'realtime', grid_id: GRILLE.id, status: 'active',
    current_player_id: JOUEUR, turn_number: 2,
    turn_started_at: new Date(DEBUT).toISOString(), turn_ends_at: new Date(FIN).toISOString(),
    winner_id: null, finish_reason: null, paused_at: null, pause_reason: null, paused_remaining_ms: null,
    ranked_ready_session_id: null, created_at: nowIso(), updated_at: nowIso(),
    state: {
      invitationId: null, difficulty: 'normal', playerIds: [JOUEUR, ADVERSAIRE], bot: null, board: {},
      racks: { [JOUEUR]: ['M', 'O', 'T', 'I', 'F'], [ADVERSAIRE]: ['A', 'B', 'C', 'D', 'E'] },
      letterBag: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      scores: { [JOUEUR]: 5, [ADVERSAIRE]: 16 }, productiveTurns: {}, inactivity: {}, rackCompletions: {},
      hint: null, hintUsed: {}, rerollUsed: {}, lastTurn: null,
      ...etat,
    },
    ...ligne,
  }
}

const poses = [{ cellIndex: 0, letter: 'M' }, { cellIndex: 1, letter: 'O' }, { cellIndex: 2, letter: 'T' }]
const brouillon = (recuA: number, turnNumber = 2) => ({ turnNumber, placements: poses, receivedAt: new Date(recuA).toISOString() })

// ── Ce que le serveur accepte d'écrire ───────────────────────────────────────

Deno.test('un brouillon n’est reçu que du joueur au trait, pendant son tour', () => {
  const ligne = partie()
  egal(brouillonRecevable(ligne, JOUEUR, 2, DEBUT + 10_000), true, 'pendant le tour')
  egal(brouillonRecevable(ligne, JOUEUR, 2, FIN + BROUILLON_MARGE_MS - 1), true, 'dans la marge d’un coup à la main')
  egal(brouillonRecevable(ligne, JOUEUR, 2, FIN + BROUILLON_MARGE_MS), false, 'après la marge')
  egal(brouillonRecevable(ligne, JOUEUR, 2, DEBUT - 1), false, 'avant le début du tour')
  egal(brouillonRecevable(ligne, ADVERSAIRE, 2, DEBUT + 10_000), false, 'pas le joueur au trait')
  egal(brouillonRecevable(ligne, JOUEUR, 1, DEBUT + 10_000), false, 'un autre tour')
  egal(brouillonRecevable(partie({}, { paused_at: nowIso() }), JOUEUR, 2, DEBUT + 10_000), false, 'partie en pause')
  egal(brouillonRecevable(partie({}, { status: 'finished' }), JOUEUR, 2, DEBUT + 10_000), false, 'partie finie')
  egal(brouillonRecevable(partie({}, { pace: 'async' }), JOUEUR, 2, DEBUT + 10_000), false, 'temps illimité')
})

Deno.test('pendant la lecture du premier tour, le joueur au trait envoie déjà ses lettres (23/11/2026)', () => {
  // Le tour n°1 commence à DEBUT, après les 30 s de lecture : on joue avant.
  const lecture = (mode: MatchRow['mode']) => partie({}, { mode, turn_number: 1 })
  egal(brouillonRecevable(lecture('normal'), JOUEUR, 1, DEBUT - 25_000), true, 'normale en lecture')
  egal(brouillonRecevable(lecture('solo'), JOUEUR, 1, DEBUT - 25_000), true, 'défi du jour en lecture')
  egal(brouillonRecevable(lecture('ranked'), JOUEUR, 1, DEBUT - 25_000), true, 'classée aussi : le premier geste coupe la lecture')
  egal(brouillonRecevable(lecture('normal'), ADVERSAIRE, 1, DEBUT - 25_000), false, 'l’autre lit, il ne joue pas')
  egal(brouillonRecevable(partie({}, { mode: 'normal' }), JOUEUR, 2, DEBUT - 1), false, 'un tour suivant attend toujours son début')
})

Deno.test('en temps illimité, « 24 h sans jouer = abandon » ne change pas', () => {
  // Un joueur qui pose des lettres puis ferme l'appli ne les voit pas jouées le
  // lendemain à sa place : le tour échu reste un tour manqué.
  const ligne = partie({}, { pace: 'async' })
  egal(lettresDuBrouillon(ligne, brouillon(FIN - 300)), [], 'brouillon ignoré')
})

// ── Ce que le serveur en relit à la fin du tour ──────────────────────────────

Deno.test('seul le brouillon de CE tour, arrivé à temps, compte', () => {
  const ligne = partie()
  egal(lettresDuBrouillon(ligne, brouillon(FIN - 300)), poses, 'arrivé dans la dernière seconde')
  egal(lettresDuBrouillon(ligne, brouillon(FIN - 300, 1)), [], 'brouillon d’un tour précédent')
  egal(lettresDuBrouillon(ligne, brouillon(FIN + BROUILLON_MARGE_MS)), [], 'arrivé trop tard')
  egal(lettresDuBrouillon(ligne, null), [], 'pas de brouillon')
})

// ── La fin du tour ───────────────────────────────────────────────────────────

Deno.test('le tour échu joue les lettres du brouillon, et ce n’est pas une absence', () => {
  const ligne = partie()
  closeExpiredTurn(ligne, GRILLE, lettresDuBrouillon(ligne, brouillon(FIN - 300)))
  const tour = ligne.state.lastTurn!
  egal(tour.kind, 'played', 'un coup joué, pas un tour manqué')
  egal(tour.fromDraft, true, 'marqué comme venu du brouillon')
  egal(tour.correct, [0, 1, 2], 'les trois lettres justes posées')
  egal(ligne.state.board['0']?.letter, 'M', 'sur le plateau')
  egal(ligne.state.inactivity[JOUEUR], 0, 'aucune absence comptée')
  egal(ligne.current_player_id, ADVERSAIRE, 'la main passe')
  egal(ligne.turn_number, 3, 'tour suivant')
})

Deno.test('sans brouillon, le tour échu reste un tour manqué, comme avant', () => {
  const ligne = partie()
  closeExpiredTurn(ligne, GRILLE, [])
  egal(ligne.state.lastTurn?.kind, 'timeout', 'tour manqué')
  egal(ligne.state.lastTurn?.fromDraft, undefined, 'rien du brouillon')
  egal(ligne.state.inactivity[JOUEUR], 1, 'une absence')
})

Deno.test('un coup envoyé trop tard ne compte toujours pas comme une absence', () => {
  const ligne = partie()
  closeExpiredTurn(ligne, GRILLE, [], { absence: false })
  egal(ligne.state.lastTurn?.kind, 'timeout', 'tour perdu')
  egal(ligne.state.inactivity[JOUEUR], 0, 'pas d’absence')
})

Deno.test('le brouillon passe la même frontière qu’un coup', () => {
  // Une case prise entre-temps, une lettre que le joueur n'a plus : écartées.
  const ligne = partie({ board: { '1': { letter: 'O', playerId: JOUEUR } }, racks: { [JOUEUR]: ['M', 'I', 'F'], [ADVERSAIRE]: [] } })
  closeExpiredTurn(ligne, GRILLE, poses)
  egal(ligne.state.lastTurn?.correct, [0], 'seul le M reste valable')
  // Rien de valable du tout : tour manqué.
  const vide = partie({ racks: { [JOUEUR]: ['Z'], [ADVERSAIRE]: [] } })
  closeExpiredTurn(vide, GRILLE, poses)
  egal(vide.state.lastTurn?.kind, 'timeout', 'aucune lettre valable')
})

// ── Les lettres en direct (02/11/2026) ──────────────────────────────────────

Deno.test('un adversaire automatique pose ses lettres au fil de sa réflexion', () => {
  const ligne = partie({ coupPrepare: { turnNumber: 2, placements: poses } })
  const reflexion = 8_000
  egal(lettresDuCoupPrepare(ligne, DEBUT - 1, reflexion), [], 'rien avant le début de son tour')
  egal(lettresDuCoupPrepare(ligne, DEBUT + 1_000, reflexion), [], 'rien tout de suite : il lit la grille')
  egal(lettresDuCoupPrepare(ligne, DEBUT + 2_000, reflexion), poses.slice(0, 1), 'la première lettre')
  egal(lettresDuCoupPrepare(ligne, DEBUT + 4_000, reflexion), poses.slice(0, 2), 'la deuxième')
  egal(lettresDuCoupPrepare(ligne, DEBUT + 6_000, reflexion), poses, 'toutes, avant la fin de sa réflexion')
  egal(lettresDuCoupPrepare(ligne, DEBUT + 60_000, reflexion), poses, 'jamais plus que son coup')
})

Deno.test('une seule lettre apparaît elle aussi avant que le coup tombe', () => {
  const ligne = partie({ coupPrepare: { turnNumber: 2, placements: poses.slice(0, 1) } })
  egal(lettresDuCoupPrepare(ligne, DEBUT + 4_000, 8_000), poses.slice(0, 1), 'à la moitié de sa réflexion')
})

Deno.test('le coup préparé d’un autre tour ne se montre pas', () => {
  const ligne = partie({ coupPrepare: { turnNumber: 1, placements: poses } })
  egal(lettresDuCoupPrepare(ligne, DEBUT + 6_000, 8_000), [], 'un coup périmé')
  egal(lettresDuCoupPrepare(partie(), DEBUT + 6_000, 8_000), [], 'aucun coup préparé')
})

Deno.test('ce que voit celui qui attend : la forme d’un envoi ordinaire, jamais le coup à venir', async () => {
  const adversaire = { playerId: ADVERSAIRE } as State['bot']
  const ligne = partie({ bot: adversaire, coupPrepare: { turnNumber: 2, placements: poses } }, { current_player_id: ADVERSAIRE })
  const sansBase = null as never

  const avant = await lettresEnDirect(sansBase, ligne, JOUEUR, DEBUT - 1)
  egal({ ...avant, prochaineA: undefined }, { turnNumber: 2, placements: [], recuA: ligne.turn_started_at }, 'rien de dû : l’heure du début du tour')

  const apres = await lettresEnDirect(sansBase, ligne, JOUEUR, DEBUT + 60_000)
  egal(apres?.placements, poses, 'tout est dû')
  if (!apres || Date.parse(apres.recuA) >= DEBUT + 60_000) throw new Error(`L’heure doit être celle de sa dernière lettre, pas celle de la lecture : ${apres?.recuA}`)

  egal(await lettresEnDirect(sansBase, ligne, ADVERSAIRE, DEBUT + 60_000), null, 'pas pour celui dont c’est le tour')
  const illimitee = partie({ bot: adversaire, coupPrepare: { turnNumber: 2, placements: poses } }, { current_player_id: ADVERSAIRE, pace: 'async' })
  egal(await lettresEnDirect(sansBase, illimitee, JOUEUR, DEBUT + 60_000), null, 'pas en temps illimité')
})

// ── Une ombre pose ses lettres comme une personne (05/11/2026) ──────────────

const gestes = [{ aMs: 9_000, cellIndex: 2, letter: 'T' }, { aMs: 10_000, cellIndex: 0, letter: 'M' }, { aMs: 16_000, cellIndex: 1, letter: 'O' }]
const ombre = { playerId: ADVERSAIRE, ghostOf: ADVERSAIRE } as State['bot']
const tourDeLOmbre = () => partie({ bot: ombre, coupPrepare: { turnNumber: 2, placements: poses, gestes } }, { current_player_id: ADVERSAIRE })
const aucuneBase = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) }) }) } as never

Deno.test('ses lettres tombent à leur heure et dans l’ordre de ses gestes', () => {
  const ligne = tourDeLOmbre()
  egal(lettresDuCoupPrepare(ligne, DEBUT + 8_999, 20_000), [], 'il lit encore')
  egal(lettresDuCoupPrepare(ligne, DEBUT + 9_000, 20_000), [{ cellIndex: 2, letter: 'T' }], 'sa première')
  egal(lettresDuCoupPrepare(ligne, DEBUT + 10_000, 20_000), [{ cellIndex: 2, letter: 'T' }, { cellIndex: 0, letter: 'M' }], 'la suivante, une seconde après')
  egal(lettresDuCoupPrepare(ligne, DEBUT + 15_999, 20_000).length, 2, 'puis il cherche')
  egal(lettresDuCoupPrepare(ligne, DEBUT + 60_000, 20_000).length, 3, 'jamais plus que son coup')
})

Deno.test('chaque lecture dit quand revenir : sa prochaine lettre, puis son coup', async () => {
  const ligne = tourDeLOmbre()
  const reflexion = botTurnDelayMs(ligne)
  const lire = (decalage: number) => lettresEnDirect(null as never, ligne, JOUEUR, DEBUT + decalage)
  egal((await lire(-1_500))?.prochaineA, new Date(DEBUT + 9_000).toISOString(), 'pendant la révélation : sa première lettre')
  egal((await lire(9_300))?.prochaineA, new Date(DEBUT + 10_000).toISOString(), 'la suivante')
  egal((await lire(9_300))?.recuA, new Date(DEBUT + 9_000).toISOString(), 'l’heure de sa dernière lettre, pas celle de la lecture')
  egal((await lire(16_100))?.prochaineA, new Date(DEBUT + reflexion).toISOString(), 'plus de lettre : son coup')
})

Deno.test('ses heures passées, on reste sur la dernière : le téléphone relit jusqu’au coup, comme avant', async () => {
  const ligne = tourDeLOmbre()
  const reflexion = botTurnDelayMs(ligne)
  egal((await lettresEnDirect(null as never, ligne, JOUEUR, DEBUT + reflexion + 500))?.prochaineA, new Date(DEBUT + reflexion).toISOString(), 'son coup, dû')
  const personne = partie({}, { current_player_id: ADVERSAIRE })
  const lecture = await lettresEnDirect(aucuneBase, personne, JOUEUR, DEBUT + 44_000)
  egal(lecture?.prochaineA, new Date(DEBUT + fantomeReflexionMs(`${personne.id}:${personne.turn_number}`)).toISOString(), 'la même chose que `nextCheckAt` face à une personne')
})

Deno.test('face à une personne, la réponse a la même forme et la même allure', async () => {
  const personne = partie({}, { current_player_id: ADVERSAIRE })
  const lecture = await lettresEnDirect(aucuneBase, personne, JOUEUR, DEBUT - 1_000)
  const face = await lettresEnDirect(null as never, tourDeLOmbre(), JOUEUR, DEBUT - 1_000)
  egal(Object.keys(lecture ?? {}).sort(), Object.keys(face ?? {}).sort(), 'les mêmes champs')
  const heure = Date.parse(lecture!.prochaineA)
  if (!(heure > DEBUT && heure < FIN)) throw new Error(`Une heure dans le tour : ${lecture!.prochaineA}`)
  // Elle avance au fil des lectures, sans jamais revenir en arrière ni sortir du tour.
  let derniere = 0
  for (let decalage = 0; decalage < 45_000; decalage += 1_000) {
    const suivante = Date.parse((await lettresEnDirect(aucuneBase, personne, JOUEUR, DEBUT + decalage))!.prochaineA)
    if (suivante < derniere || suivante > FIN) throw new Error(`À ${decalage} ms : ${new Date(suivante).toISOString()}`)
    derniere = suivante
  }
})
