// Naissance d'une partie — choix de la grille, état initial, écriture en base.
//
// Tout ce qui précède le premier tour vit ici : quelle grille les deux joueurs
// reçoivent, ce que contient le plateau à la seconde zéro, et comment la ligne
// est posée sans écraser celle d'un autre.
//
// LE POINT DÉLICAT, ET LA RAISON D'ÊTRE DE CE MODULE : deux parties créées à
// la même seconde peuvent tirer la même grille, chacune ayant choisi avant que
// l'autre n'existe. La parade — la plus jeune cède et retire — vit dans
// `resolveAtomicGridCollision`. `createMatch` en tenait une copie, qui avait
// DIVERGÉ tant qu'elles étaient noyées à mille lignes d'écart ; il l'appelle
// désormais (22/10/2026), avec les marqueurs du défi du jour.
//
// La grille du défi du jour est exclue de cette rotation : elle est partagée
// par tous les joueurs du jour, la faire tourner viderait le défi de son sens.
//
// `persist` porte l'autre garde : une écriture conditionnée à `updated_at`, qui
// refuse plutôt que d'écraser le tour joué entre-temps par l'adversaire.

import { createBotPersona, forceApresLaDernierePartie, type BotSkill } from '../../../src/botOpponents.ts'
import { toutesLesLignes } from '../_shared/lectures.ts'
import { normalRotationGrids } from '../../../src/dailyThemes.ts'
import { CHOIX_DU_SERVEUR_PAR_DEFAUT, grillesPourLeChoix, typeTire, type ChoixDeGrilles, type TypeDeGrille } from '../../../src/grillesOmbres.ts'
import { fnv1a } from '../../../src/hachage.ts'
import { RECENT_GRID_AVOIDANCE_LIMIT, selectGridForPlayers, shouldYieldActiveGridClaim } from '../../../src/gridSelection.ts'
import type { AdminClient } from '../_shared/supabaseClients.ts'
import { neededLetters, refill, ruleGrid } from './matchGrid.ts'
import { ASYNC_TURN_MS, CHAINE_TOUR_MS, nowIso, REALTIME_TURN_MS, TOUR_CALME_MS, type Bot, type CatalogGrid, type FamilleDeForce, type MatchRow, type Mode, type Pace, type State, type Variante } from './matchModel.ts'
import { chaineVierge } from './matchTurns.ts'

export type ActiveMatchGrid = { id: string; gridId: string; createdAt: string }

export type AtomicMatchResult = {
  status: 'en-partie' | 'occupied' | 'candidate' | 'waiting' | 'retry' | 'matched' | 'ready' | 'accepted' | 'started' | 'already-playing' | 'pending' | 'cancelled' | 'declined' | 'expired' | 'unavailable' | 'forbidden' | 'invalid'
  created?: boolean
  opponentId?: string
  claimToken?: string
  matchId?: string
  readySessionId?: string
  closedNormalMatchIds?: Array<string | null>
  match?: MatchRow
  /** File normale : les cases « Ombres » / « Définitions » du candidat (20261213200000). */
  choixGrilles?: string
}

export class MatchStateConflictError extends Error {
  constructor(readonly latest: MatchRow) {
    super('La partie a été synchronisée avec son état le plus récent.')
    this.name = 'MatchStateConflictError'
  }
}

export const READY_MS = 1_800

/**
 * LA FENÊTRE DE LECTURE, avant le tout premier tour d'une partie en temps
 * limité.
 *
 * Le premier joueur découvre la grille en même temps que son chronomètre
 * démarre ; le second, lui, a lu les définitions pendant le tour du premier.
 * Remarque d'un testeur, le 17/09/2026, et elle est juste : le désavantage est
 * structurel, pas une impression.
 *
 * Le tour n°1 ne court donc pour personne pendant ces trente secondes (quinze
 * jusqu'au 19/09/2026 : pas assez pour lire toute la grille, selon le
 * propriétaire). Les deux joueurs lisent, puis le premier joue ses quarante-cinq
 * secondes entières.
 *
 * Ce n'est pas un mécanisme neuf : c'est READY_MS, la fenêtre qui existait déjà
 * avant chaque tour, allongée pour le premier. Le client sait depuis le
 * 20/07/2026 qu'aucune lettre ne se pose avant `turn_started_at`.
 *
 * ⚠️ Écrite AUSSI dans `server/match/config.ts` (serveur de test) et dans la
 * migration qui démarre les parties classées, en plpgsql. `matchTiming.test.ts`
 * tient les trois d'accord.
 */
export const FIRST_TURN_READING_MS = 30_000

export async function activeMatchesForPlayers(
  admin: AdminClient,
  playerIds: string[],
  excludedMatchId?: string,
): Promise<ActiveMatchGrid[]> {
  if (!playerIds.length) return []
  const { data: participantRows, error: participantError } = await admin.from('match_participants')
    .select('match_id')
    .in('user_id', playerIds)
  if (participantError) throw participantError
  const matchIds = [...new Set((participantRows ?? [])
    .map(item => item.match_id as string)
    .filter(matchId => matchId && matchId !== excludedMatchId))]
  if (!matchIds.length) return []
  const { data: matchRows, error: matchError } = await admin.from('server_matches')
    .select('id,grid_id,created_at')
    .in('id', matchIds)
    .eq('status', 'active')
  if (matchError) throw matchError
  return (matchRows ?? []).map(item => ({
    id: item.id as string,
    gridId: item.grid_id as string,
    createdAt: item.created_at as string,
  }))
}

type HistoriqueJoueur = { recent: string[]; counts: Record<string, number> }

/**
 * Tout ce que chaque joueur a joué : ses 5 dernières grilles (à éviter) et le
 * nombre de parties par grille (la moins jouée d'abord, src/gridSelection.ts).
 * Anciens identifiants rattachés aux grilles renommées, archive comprise
 * (`server_player_grid_plays`, migration 20260915150000).
 */
export async function historiquesJoueurs(admin: AdminClient, playerIds: string[]): Promise<HistoriqueJoueur[]> {
  if (!playerIds.length) return []
  // Par pages (22/10/2026) : une ligne par joueur et par grille jouée. Deux
  // habitués qui ont fait le tour des ~620 grilles normales dépassent déjà les
  // 1 000 lignes que Supabase rend au plus.
  const { data, error } = await toutesLesLignes((de, a) => admin
    .rpc('server_player_grid_plays', { p_user_ids: playerIds })
    .order('user_id').order('grid_id').range(de, a))
    .then(lignes => ({ data: lignes as unknown, error: null as unknown }), (raison: unknown) => ({ data: null, error: raison }))
  if (!error && Array.isArray(data)) {
    const lignes = data as Array<{ user_id: string; grid_id: string; plays: number | string; last_played_at: string | null }>
    return playerIds.map(playerId => {
      const miennes = lignes.filter(ligne => ligne.user_id === playerId)
      return {
        recent: [...miennes]
          .sort((gauche, droite) => Date.parse(droite.last_played_at ?? '') - Date.parse(gauche.last_played_at ?? ''))
          .slice(0, RECENT_GRID_AVOIDANCE_LIMIT)
          .map(ligne => ligne.grid_id),
        counts: Object.fromEntries(miennes.map(ligne => [ligne.grid_id, Number(ligne.plays) || 0])),
      }
    })
  }
  // Repli (fonction absente) : l'ancien tirage, 5 dernières grilles sans comptes.
  return Promise.all(playerIds.map(async playerId => {
    const { data: recentes } = await admin.from('grid_player_history')
      .select('grid_id').eq('user_id', playerId)
      .order('completed_at', { ascending: false }).limit(RECENT_GRID_AVOIDANCE_LIMIT)
    return { recent: (recentes ?? []).map(item => item.grid_id as string), counts: {} }
  }))
}

/**
 * Une ligne de `server_grid_selection` : le strict nécessaire au tirage. `ombres` n'existe
 * qu'après la migration 20261213200000 : absent, la grille est une grille à définitions.
 */
type GridSelectionRow = { id: string; daily_only: boolean; ombres?: boolean | null; words: Array<{ answer: string }> | null }

/** Le thème demandé n'a aucune grille active. */
export class ThemeSansGrilleError extends Error {
  constructor(theme: string) {
    super(`Aucune grille active pour le thème « ${theme} ».`)
    this.name = 'ThemeSansGrilleError'
  }
}

export async function chooseGrid(
  admin: AdminClient,
  seed: string,
  playerIds: string[],
  excludedMatchId?: string,
  /** MotMan+ : les grilles de ce thème, celles que le tirage normal écarte. */
  theme?: string,
  /**
   * Les cases « Ombres » / « Définitions » (src/grillesOmbres.ts). Sans elles : les
   * définitions seules, ce que veulent la classée et les clients d'avant les ombres.
   */
  choix: ChoixDeGrilles = CHOIX_DU_SERVEUR_PAR_DEFAUT,
): Promise<CatalogGrid> {
  // ON NE LIT PLUS TOUT LE CATALOGUE POUR N'EN GARDER QU'UNE GRILLE.
  //
  // Cette requête chargeait la charge utile ENTIÈRE des grilles actives à chaque
  // création de partie. Mesuré le 17/09/2026, catalogue v30, 166 grilles :
  // 1 089 Ko transférés, dont 18 Ko utiles. Les images en `data:` — 65 % du
  // poids — traversaient le réseau pour être jetées aussitôt.
  //
  // `server_grid_selection` (migration 20260918060000) n'expose que ce dont le
  // tirage a besoin : l'identifiant, les réponses pour le délai de répétition,
  // et le drapeau du défi du jour. La grille RETENUE est ensuite chargée par
  // son identifiant, comme le défi du jour le fait déjà.
  //
  // 13/10/2026, catalogue v41 : 285 des 904 grilles sont à thème, et le tirage
  // les jetait après les avoir lues (262 Ko par partie, dont 52 Ko pour rien).
  // La base les écarte désormais ; `normalRotationGrids`, plus bas, reste la
  // règle qui fait foi.
  //
  // 22/10/2026 : lue PAR PAGES. Supabase coupe toute réponse à 1 000 lignes sans
  // le dire : passé ce nombre, les grilles rangées après la 1 000e ne seraient
  // jamais sorties, et « la moins jouée d'abord » ne les aurait pas vues.
  //
  // 13/12/2026 : avec les 243 grilles des ombres, la lecture passait 300 Ko (305 Ko pour
  // 961 grilles). Le TYPE de grille est tiré avant la lecture, et seule la part de ce type
  // est lue : une partie à définitions lit ~255 Ko, une partie des ombres ~50 Ko, et les
  // grilles des ombres à venir n'alourdissent plus les parties à définitions.
  const lire = (type?: TypeDeGrille) => toutesLesLignes((de, a) => {
    // `*` et non une liste : la colonne `ombres` arrive par une migration (13/12/2026).
    // La vue reste étroite (identifiant, drapeaux, réponses), `*` n'apporte rien de lourd.
    const requete = admin.from('server_grid_selection').select('*').eq('active', true)
    const filtree = theme ? requete.eq('daily_only', true).eq('theme', theme) : requete.eq('daily_only', false)
    return (type ? filtree.eq('ombres', type === 'ombres') : filtree).order('id').range(de, a)
  })
  const lireLeTirage = async (): Promise<GridSelectionRow[]> => {
    if (theme) return await lire()
    const type = typeTire(choix, fnv1a(`${seed}:type`))
    try {
      const lignes = await lire(type)
      // Le type tiré n'a aucune grille (pas encore d'ombres au catalogue) : l'autre type.
      return lignes.length ? lignes : await lire(type === 'ombres' ? 'definitions' : 'ombres')
    } catch (erreur) {
      // Déployée avant la migration 20261213200000, la colonne `ombres` n'existe pas (42703) :
      // tout lire, comme avant. `grillesPourLeChoix`, plus bas, fait alors le tri.
      if ((erreur as { code?: string } | null)?.code === '42703') return await lire()
      throw erreur
    }
  }
  const [selectionRows, histories, activeMatches] = await Promise.all([
    lireLeTirage(),
    historiquesJoueurs(admin, playerIds),
    activeMatchesForPlayers(admin, playerIds, excludedMatchId),
  ])
  if (!selectionRows.length) throw theme ? new ThemeSansGrilleError(theme) : new Error('Le catalogue serveur est vide.')
  // Les grilles à thème sont RÉSERVÉES au défi du jour, qui les charge par son
  // identifiant (`activeGridById`). Elles restent `active` — sans quoi le défi
  // ne pourrait pas les servir — et c'est donc ICI qu'elles sortent du tirage :
  // sinon un joueur tomberait dessus en partie normale, et arriverait au défi
  // en connaissant déjà les réponses.
  const candidates = (selectionRows as GridSelectionRow[]).map(ligne => ({
    id: ligne.id,
    words: ligne.words ?? [],
    dailyOnly: ligne.daily_only,
    ombres: ligne.ombres === true,
  }))
  // Hors thème : d'abord le TYPE de grille (part fixe des ombres quand les deux cases sont
  // cochées), ensuite la moins jouée dans ce type. Une grille des ombres n'a pas de thème :
  // un tirage à thème ne la voit jamais.
  const retenue = selectGridForPlayers({
    grids: theme ? candidates : grillesPourLeChoix(normalRotationGrids(candidates), choix, fnv1a(`${seed}:type`)),
    recentGridIdsByPlayer: histories.map(historique => historique.recent),
    playCountsByPlayer: histories.map(historique => historique.counts),
    activeGridIds: activeMatches.map(item => item.gridId),
    seed,
  }).grid
  const grid = await activeGridById(admin, retenue.id)
  // Entre le tirage et ce chargement, une publication de catalogue pourrait
  // avoir désactivé la grille. Le cas est théorique — la bascule est atomique —
  // mais il vaut mieux une erreur nommée qu'une grille vide côté joueur.
  if (!grid) throw new Error(`La grille tirée (${retenue.id}) n'est plus active au catalogue.`)
  return grid
}

/**
 * Force du bot d'après le NIVEAU du joueur — défi du jour ET file normale.
 * La règle vit dans src/botOpponents.ts, à côté des plages de niveau qu'elle
 * doit respecter ; elle est réexportée ici parce que tout le serveur l'appelle
 * par ce module.
 */
export { botSkillForLevel } from '../../../src/botOpponents.ts'

/** Niveau du joueur lu en base, borné 1-50. Jamais sur déclaration du client. */
export async function playerLevel(admin: AdminClient, userId: string): Promise<number> {
  const { data } = await admin.from('player_progress').select('level').eq('user_id', userId).maybeSingle()
  return Math.min(50, Math.max(1, Number(data?.level ?? 1)))
}

/**
 * La force de son prochain adversaire, d'après sa dernière partie contre lui dans
 * l'historique, gardée 90 jours. Sans partie, celle de son niveau (`botOpponents.ts`).
 *
 * Une force par famille (05/11/2026) : En chaîne (`famille` absente), et les parties à thème
 * avec chrono, en règles normales. Elles ne se jouent pas pareil : l'une ne doit pas durcir
 * l'autre.
 */
export async function forceDuProchainAdversaire(admin: AdminClient, userId: string, skill: BotSkill, famille?: FamilleDeForce): Promise<number> {
  const requete = admin.from('grid_player_history').select('force_adversaire,outcome').eq('user_id', userId)
    .not('force_adversaire', 'is', null)
  const { data } = await (famille ? requete.eq('famille_force', famille) : requete.is('famille_force', null))
    .order('completed_at', { ascending: false }).limit(1).maybeSingle()
  // Un abandon ne fait pas tomber l'adversaire sous son niveau (audit du 12/11/2026, n° 8).
  return forceApresLaDernierePartie(data ? { force: Number(data.force_adversaire), issue: String(data.outcome) } : null, skill)
}

export function createBot(seed: string, preferredSkill?: BotSkill, force?: number): Bot {
  const persona = createBotPersona(seed, preferredSkill)
  // server_matches.current_player_id is a UUID foreign-key shaped column.
  // Bot identities stay internal through state.bot, so a regular UUID is both
  // sufficient to distinguish them and safe to persist when their turn starts.
  return { playerId: crypto.randomUUID(), ...persona, ...(force === undefined ? {} : { force }) }
}

export async function playersBlocked(admin: AdminClient, firstId: string, secondId: string): Promise<boolean> {
  const { data } = await admin.from('blocks').select('owner_id').or(`and(owner_id.eq.${firstId},blocked_id.eq.${secondId}),and(owner_id.eq.${secondId},blocked_id.eq.${firstId})`).limit(1)
  return Boolean(data?.length)
}

export function initialMatchState(grid: CatalogGrid, hostId: string, guestId: string, invitationId: string | null, bot: Bot | null, variante: Variante = 'classique', seul = false): State {
  const rules = ruleGrid(grid)
  const state: State = {
    invitationId, difficulty: bot?.skill === 'beginner' ? 'easy' : bot?.skill === 'expert' ? 'hard' : 'normal',
    playerIds: [hostId, guestId], bot, board: {}, racks: {}, letterBag: neededLetters(rules, {}), scores: { [hostId]: 0, [guestId]: 0 },
    productiveTurns: { [hostId]: 0, [guestId]: 0 }, inactivity: { [hostId]: 0, [guestId]: 0 },
    rackCompletions: { [hostId]: 0, [guestId]: 0 },
    hint: null, hintUsed: {}, rerollUsed: {}, lastTurn: null,
    ...(variante === 'chaine' ? { chaine: chaineVierge(1) } : {}),
    ...(grid.ombres === true ? { grilleDesOmbres: true as const } : {}),
  }
  state.racks[hostId] = refill(rules, state, hostId, [])
  // Seul au calme : personne ne garde de lettres, toutes restent pour lui.
  state.racks[guestId] = seul ? [] : refill(rules, state, guestId, [])
  return state
}

/**
 * Grille imposée (défi du jour) si elle existe ET reste active au catalogue.
 * Sinon `null` : l'appelant retombe silencieusement sur la sélection normale,
 * conformément au contrat 3 — le joueur a toujours une grille.
 */
export async function activeGridById(admin: AdminClient, gridId: string): Promise<CatalogGrid | null> {
  const { data, error } = await admin.from('server_grid_catalog')
    .select('payload').eq('id', gridId).eq('active', true).maybeSingle()
  if (error || !data) return null
  return data.payload as CatalogGrid
}

export type CreateMatchOptions = {
  /** Marque le match comme défi du jour (remonté au client par `view`). */
  isDaily?: boolean
  /** Clé de jour Europe/Paris, calculée sur l'horloge SERVEUR. */
  dailyDate?: string
  /** Grille du calendrier du jour : partagée par tous les joueurs. */
  forcedGridId?: string | null
  /** MotMan+ : ce que la partie porte en plus (partie au calme, thème choisi). */
  marques?: Pick<State, 'calme' | 'themeChoisi'>
  /** Les cases « Ombres » / « Définitions » du joueur. Sans elles : définitions. */
  choixDeGrilles?: ChoixDeGrilles
  /** Le défi des mardis et vendredis se joue En chaîne (semaine du défi, 13/12/2026). */
  variante?: Variante
}

/** Le choix gardé dans l'état, seulement s'il ouvre aux ombres : sinon l'état reste celui d'avant. */
function marqueDuChoix(choix: ChoixDeGrilles | undefined): Pick<State, 'choixDeGrilles'> {
  return choix && choix !== CHOIX_DU_SERVEUR_PAR_DEFAUT ? { choixDeGrilles: choix } : {}
}

export async function createMatch(
  admin: AdminClient,
  hostId: string,
  guestId: string,
  mode: Mode,
  pace: Pace,
  invitationId: string | null,
  bot: Bot | null,
  options: CreateMatchOptions = {},
) {
  const humanPlayerIds = [hostId, guestId].filter(id => id !== bot?.playerId)
  const selectionSeed = `${hostId}:${guestId}:${Date.now()}`
  const forcedGrid = options.forcedGridId ? await activeGridById(admin, options.forcedGridId) : null
  // Le défi du jour porte ses marqueurs dans l'état persisté : `view` les relit à
  // chaque chargement, y compris après une reprise sur coupure.
  const marquer = (state: State): State => ({
    ...state,
    ...(options.isDaily && options.dailyDate ? { isDaily: true, dailyDate: options.dailyDate } : {}),
    ...options.marques,
    ...marqueDuChoix(options.choixDeGrilles),
  })
  const grid = forcedGrid ?? await chooseGrid(admin, selectionSeed, humanPlayerIds, undefined, undefined, options.choixDeGrilles)
  const startedAt = new Date(Date.now() + (pace === 'realtime' ? FIRST_TURN_READING_MS : READY_MS))
  const calme = Boolean(options.marques?.calme)
  // Au calme, la partie suit la mécanique En chaîne sans chrono ; En chaîne, un tour de chaîne.
  const variante: Variante = calme ? 'chaine' : options.variante ?? 'classique'
  const endsAt = new Date(startedAt.getTime() + (calme ? TOUR_CALME_MS : variante === 'chaine' && pace === 'realtime' ? CHAINE_TOUR_MS : pace === 'realtime' ? REALTIME_TURN_MS : ASYNC_TURN_MS))
  const state = marquer(initialMatchState(grid, hostId, guestId, invitationId, bot, variante, calme))
  const { data: insertedRow, error } = await admin.from('server_matches').insert({
    mode, pace, grid_id: grid.id, state, status: 'active', current_player_id: hostId,
    turn_number: 1, turn_started_at: startedAt.toISOString(), turn_ends_at: endsAt.toISOString(),
  }).select('*').single()
  if (error || !insertedRow) throw error ?? new Error('Création impossible.')
  const row = insertedRow as MatchRow
  const participants = humanPlayerIds.map(user_id => ({ match_id: row.id, user_id, opponent_id: bot ? null : (user_id === hostId ? guestId : hostId) }))
  if (participants.length) {
    const { error: participantError } = await admin.from('match_participants').insert(participants)
    if (participantError) {
      await admin.from('server_matches').delete().eq('id', row.id)
      throw participantError
    }
  }

  // La grille du défi du jour est EXCLUE de la parade à la collision : elle est
  // partagée par tous les joueurs du jour, la faire tourner viderait le défi de
  // son sens. Une grille de repli, elle, cède comme les autres — et la partie
  // reste un défi du jour (`marquer`).
  if (forcedGrid) return { row, grid }
  return resolveAtomicGridCollision(admin, row, grid, hostId, guestId, invitationId, bot, selectionSeed, marquer)
}

export async function prepareAtomicMatch(
  admin: AdminClient,
  hostId: string,
  guestId: string,
  pace: Pace,
  invitationId: string | null,
  bot: Bot | null,
  variante: Variante = 'classique',
  /** MotMan+ : l'invitation d'un ami sur un thème. */
  theme?: string | null,
  /** Les cases « Ombres » / « Définitions » mises en commun. Sans elles : définitions. */
  choix?: ChoixDeGrilles,
) {
  const humanPlayerIds = [hostId, guestId].filter(id => id !== bot?.playerId)
  const selectionSeed = `${hostId}:${guestId}:${Date.now()}`
  const grid = await chooseGrid(admin, selectionSeed, humanPlayerIds, undefined, theme ?? undefined, choix)
  const startedAt = new Date(Date.now() + (pace === 'realtime' ? FIRST_TURN_READING_MS : READY_MS))
  const dureeDuTour = variante === 'chaine' ? CHAINE_TOUR_MS : pace === 'realtime' ? REALTIME_TURN_MS : ASYNC_TURN_MS
  const endsAt = new Date(startedAt.getTime() + dureeDuTour)
  const state: State = { ...initialMatchState(grid, hostId, guestId, invitationId, bot, variante), ...(theme ? { themeChoisi: theme } : {}), ...marqueDuChoix(choix) }
  return { grid, state, startedAt, endsAt, selectionSeed, humanPlayerIds }
}

/**
 * Deux parties créées à la même seconde ont pu tirer la même grille, chacune
 * avant que l'autre n'existe. La plus ancienne la garde ; la plus jeune en
 * retire une, contre toutes les grilles actives de ses joueurs.
 *
 * `marquer` ajoute à l'état neuf ce que la partie portait déjà : les marqueurs
 * du défi du jour quand c'est `createMatch` qui appelle.
 */
export async function resolveAtomicGridCollision(
  admin: AdminClient,
  initialRow: MatchRow,
  initialGrid: CatalogGrid,
  hostId: string,
  guestId: string,
  invitationId: string | null,
  bot: Bot | null,
  selectionSeed: string,
  marquer: (state: State) => State = state => state,
) {
  const humanPlayerIds = [hostId, guestId].filter(id => id !== bot?.playerId)
  let row = initialRow
  let grid = initialGrid

  // The RPC makes one queue/invitation transition indivisible. This secondary
  // pass only preserves grid diversity across different concurrent matches.
  for (let collisionAttempt = 0; collisionAttempt < 3; collisionAttempt += 1) {
    const otherActiveMatches = await activeMatchesForPlayers(admin, humanPlayerIds, row.id)
    const sameGridMatches = otherActiveMatches.filter(item => item.gridId === grid.id)
    if (!sameGridMatches.length) break
    const newerThanConflict = shouldYieldActiveGridClaim(
      { id: row.id, createdAt: row.created_at },
      sameGridMatches.map(item => ({ id: item.id, createdAt: item.createdAt })),
    )
    if (!newerThanConflict) break
    const theme = initialRow.state.themeChoisi
    const choix = initialRow.state.choixDeGrilles
    const replacement = await chooseGrid(admin, `${selectionSeed}:collision:${collisionAttempt}`, humanPlayerIds, row.id, theme, choix)
    if (replacement.id === grid.id) break
    // Une grille de rechange ne change pas la partie : un duel en chaîne le reste, un thème
    // aussi, et les cases « Ombres » / « Définitions » des joueurs tiennent toujours.
    const state = marquer({ ...initialMatchState(replacement, hostId, guestId, invitationId, bot, initialRow.state.chaine ? 'chaine' : 'classique', Boolean(initialRow.state.calme)), ...(theme ? { themeChoisi: theme } : {}), ...marqueDuChoix(choix) })
    const { data: updatedRow, error: updateError } = await admin.from('server_matches')
      // `updated_at` bouge avec la grille : un client qui avait lu la partie
      // avant le changement recevait sinon « rien de nouveau » et gardait
      // l'ancienne grille à l'écran (relevé le 19/09/2026).
      .update({ grid_id: replacement.id, state, updated_at: nowIso() })
      .eq('id', row.id)
      .select('*')
      .single()
    if (updateError || !updatedRow) throw updateError ?? new Error('Rotation de grille impossible.')
    row = updatedRow as MatchRow
    grid = replacement
  }
  return { row, grid }
}

export async function atomicResult(
  request: PromiseLike<{ data: unknown; error: { message?: string } | null }>,
): Promise<AtomicMatchResult> {
  const { data, error } = await request
  if (error) throw error
  if (!data || typeof data !== 'object') throw new Error('Transition atomique invalide.')
  return data as AtomicMatchResult
}

/**
 * `server_matchmake_atomic` avec les cases « Ombres » / « Définitions » (20261213200000).
 * Déployée AVANT cette migration, match-api retombe sur l'ancienne signature : sinon
 * PostgREST ne trouverait pas la fonction (PGRST202) et plus personne n'aurait de partie.
 */
export async function appelerLaFile(admin: AdminClient, parametres: Record<string, unknown> & { p_choix_grilles: ChoixDeGrilles }): Promise<AtomicMatchResult> {
  const reponse = await admin.rpc('server_matchmake_atomic', parametres)
  if ((reponse.error as { code?: string } | null)?.code === 'PGRST202') {
    const anciens: Record<string, unknown> = { ...parametres }
    delete anciens.p_choix_grilles
    return atomicResult(admin.rpc('server_matchmake_atomic', anciens))
  }
  return atomicResult(Promise.resolve(reponse))
}

export async function persist(admin: AdminClient, row: MatchRow) {
  const updatedAt = nowIso()
  const { data, error } = await admin.from('server_matches').update({
    state: row.state, status: row.status, current_player_id: row.current_player_id || null, turn_number: row.turn_number,
    turn_started_at: row.turn_started_at, turn_ends_at: row.turn_ends_at, winner_id: row.winner_id,
    finish_reason: row.finish_reason, updated_at: updatedAt,
  }).eq('id', row.id).eq('updated_at', row.updated_at).select('*').maybeSingle()
  if (error) throw error
  if (!data) {
    const { data: latest, error: reloadError } = await admin.from('server_matches').select('*').eq('id', row.id).maybeSingle()
    if (reloadError) throw reloadError
    if (!latest) throw new Error('Partie introuvable après synchronisation.')
    throw new MatchStateConflictError(latest as MatchRow)
  }
  return data as MatchRow
}
