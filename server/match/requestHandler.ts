import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { canUseHint, canUseReroll, hintCandidatesForRequest, indicesUtilises, tourOuvert } from '../../src/gameRules'
import { fnv1a } from '../../src/hachage'
import {
  ASYNC_INVITATION_DURATION_MS, AUTOMATIC_TURN_SUBMIT_GRACE_MS, INVITATION_DURATION_MS,
  REALTIME_SEARCH_STALE_MS, TURN_SUBMIT_GRACE_MS,
} from './config'
import { lireDemandeDeLettre, lireVariante } from '../../supabase/functions/match-api/matchChaine.ts'
import { lireDemandePlus, lireTheme } from '../../src/reglesPlus'
import { choixCommun, CHOIX_DU_SERVEUR_PAR_DEFAUT, lireChoixDeGrilles, type ChoixDeGrilles } from '../../src/grillesOmbres'
import { readBody, sendJson, sendNoContent } from './http'
import { estUnGeste } from '../../supabase/functions/match-api/lectureCoupee.ts'
import {
  brouillonAccepte, cederLaPlace, indiceAuCalme, cloreTourEchu, confirmerPresence, enDirectPour, fermerChaine, filtrerCoup, grilleDeRegles, jouerCoup,
  couperLaLectureLocale, lettresRestantes, partieAuto, partieAutoEnLecture, poserLettre, preparerChevalets, remplirChevalet, terminer, vainqueurAuxPoints,
} from './regles'
import type { BotProfile, MatchDatabase, MatchMode, MatchPace, MatchVariante, StoredMatch } from './types'

type PublicPlayer = { displayName: string; online: boolean }

export type MatchRequestContext = {
  database: MatchDatabase
  cleanPlayerId(value: unknown): string
  publicUser(playerId: string): PublicPlayer | null
  areFriends(left: string, right: string): boolean
  activeMatches(playerId: string, pace?: MatchPace): StoredMatch[]
  resolveExpired(): void
  lobbyState(playerId: string): unknown
  publicMatch(match: StoredMatch): unknown
  saveDatabase(): void
  lancerPartiePlus(playerId: string, theme: string | null, calme: boolean): StoredMatch
  themesDuCatalogue(playerId: string): unknown
  createMatch(hostId: string, guestId: string, mode: MatchMode, pace: MatchPace, sourceId: string, invitationId?: string | null, bot?: BotProfile | null, turnMs?: number, variante?: MatchVariante, choix?: ChoixDeGrilles): StoredMatch
}

export async function handleMatchRequest(request: IncomingMessage, response: ServerResponse, context: MatchRequestContext): Promise<void> {
  // L'instant où la requête est ARRIVÉE, comme `recuA` dans match-api : les
  // échéances se comparent à lui, pas à la fin de sa préparation.
  const recuA = Date.now()
  const {
    database, cleanPlayerId, publicUser, areFriends, activeMatches, resolveExpired, lobbyState,
    publicMatch, saveDatabase, createMatch, lancerPartiePlus, themesDuCatalogue,
  } = context
  const url = new URL(request.url ?? '/', 'http://motman.local')
  const route = url.pathname.replace(/^\/api\/matches\/?/, '').replace(/^\/+/, '')

  if (request.method === 'GET' && route === 'state') {
    const playerId = cleanPlayerId(url.searchParams.get('playerId'))
    if (!playerId) return sendJson(response, 400, { error: 'Identité invalide.' })
    const liveSearch = database.searches.find(search => search.playerId === playerId && search.pace === 'realtime')
    if (liveSearch) liveSearch.updatedAt = new Date().toISOString()
    return sendJson(response, 200, lobbyState(playerId))
  }

  if (request.method === 'GET' && route.startsWith('match/')) {
    resolveExpired()
    const playerId = cleanPlayerId(url.searchParams.get('playerId'))
    const matchId = route.slice('match/'.length)
    const match = database.matches.find(candidate => candidate.id === matchId && candidate.playerIds.includes(playerId))
    if (!match) return sendJson(response, 404, { error: 'Partie introuvable.' })
    if (preparerChevalets(match)) {
      match.updatedAt = new Date().toISOString()
      saveDatabase()
    }
    const enDirect = enDirectPour(match, playerId)
    if (url.searchParams.get('since') === match.updatedAt) return enDirect ? sendJson(response, 200, { unchanged: true, enDirect }) : sendNoContent(response)
    return sendJson(response, 200, { ...publicMatch(match) as Record<string, unknown>, ...(enDirect ? { enDirect } : {}) })
  }

  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Méthode non autorisée.' })
  let body: Record<string, unknown>
  try { body = await readBody(request) } catch { return sendJson(response, 400, { error: 'Requête invalide.' }) }
  const playerId = cleanPlayerId(body.playerId)
  if (!playerId || !publicUser(playerId)) return sendJson(response, 400, { error: 'Profil joueur invalide.' })

  if (route === 'unregister') {
    database.invitations = database.invitations.filter(invitation => invitation.hostId !== playerId && invitation.guestId !== playerId)
    database.matches = database.matches.filter(match => !match.playerIds.includes(playerId))
    database.searches = database.searches.filter(search => search.playerId !== playerId)
    saveDatabase()
    return sendJson(response, 200, { ok: true })
  }

  if (route === 'result/acknowledge') {
    const resultId = typeof body.resultId === 'string' ? body.resultId : ''
    const matchId = typeof body.matchId === 'string' ? body.matchId : ''
    const match = database.matches.find(candidate =>
      candidate.status === 'finished'
      && candidate.pace === 'async'
      && candidate.playerIds.includes(playerId)
      && candidate.id === (resultId || matchId))
    if (match && !match.resultAcknowledgedBy?.includes(playerId)) {
      match.resultAcknowledgedBy = [...(match.resultAcknowledgedBy ?? []), playerId]
      saveDatabase()
    }
    return sendJson(response, 200, lobbyState(playerId))
  }

  if (route === 'result/feedback') {
    const resultId = typeof body.resultId === 'string' ? body.resultId : ''
    const quality = body.quality === 'yes' || body.quality === 'no'
    if (!quality) return sendJson(response, 400, { error: 'Avis invalide.' })
    const match = database.matches.find(candidate =>
      candidate.status === 'finished'
      && candidate.playerIds.includes(playerId)
      && candidate.id === resultId)
    if (!match) return sendJson(response, 404, { error: 'Résultat introuvable.' })
    if (!match.resultFeedbackBy?.includes(playerId)) {
      match.resultFeedbackBy = [...(match.resultFeedbackBy ?? []), playerId]
      saveDatabase()
    }
    return sendJson(response, 200, { recorded: true })
  }

  if (route === 'plus/themes') return sendJson(response, 200, { themes: themesDuCatalogue(playerId) })
  if (route === 'plus/partie') {
    resolveExpired()
    const demande = lireDemandePlus(body)
    if (!demande) return sendJson(response, 400, { error: 'Partie invalide.' })
    return sendJson(response, 200, { match: publicMatch(lancerPartiePlus(playerId, demande.theme, demande.calme)) })
  }
  // Pas de temps réel ici : l'envoi est vérifié, et la bulle reste chez celui qui l'envoie.
  if (route === 'emote') return sendJson(response, 200, { statut: 'envoyee' })

  if (route === 'create') {
    resolveExpired()
    const targetId = cleanPlayerId(body.targetId)
    const variante = lireVariante(body.variante)
    const pace: MatchPace | '' = variante === 'chaine' || body.pace === 'realtime' ? 'realtime' : body.pace === 'async' ? 'async' : ''
    if (!pace) return sendJson(response, 400, { error: 'Rythme de partie invalide.' })
    const target = publicUser(targetId)
    if (!target || !areFriends(playerId, targetId)) return sendJson(response, 404, { error: 'Cet ami est introuvable.' })
    if (pace === 'realtime' && !target.online) return sendJson(response, 409, { error: `${target.displayName} est hors ligne.` })
    if (pace === 'realtime' && (activeMatches(playerId, 'realtime').length || activeMatches(targetId, 'realtime').length))
      return sendJson(response, 409, { error: 'Un des joueurs est déjà en partie.' })
    // L'ami m'a déjà invité au même rythme : l'inviter à mon tour, c'est accepter
    // son invitation — une seule partie pour les deux. Même règle que match-api
    // (supabase/functions/match-api/matchInvitations.ts), relevée le 18/09/2026.
    const croisee = database.invitations.find(invitation => invitation.status === 'pending' &&
      invitation.hostId === targetId && invitation.guestId === playerId && invitation.pace === pace && (invitation.variante ?? 'classique') === variante)
    if (croisee) {
      const match = createMatch(croisee.hostId, croisee.guestId, 'friend', croisee.pace, croisee.id, croisee.id, null, undefined, variante, croisee.choixGrilles)
      database.matches.push(match)
      croisee.status = 'accepted'
      croisee.matchId = match.id
      saveDatabase()
      return sendJson(response, 200, lobbyState(playerId))
    }
    const existing = database.invitations.find(invitation => invitation.status === 'pending' &&
      ((invitation.hostId === playerId && invitation.guestId === targetId) || (invitation.hostId === targetId && invitation.guestId === playerId)))
    if (!existing) {
      const createdAt = new Date()
      const invitationDuration = pace === 'async' ? ASYNC_INVITATION_DURATION_MS : INVITATION_DURATION_MS
      // Les cases de celui qui invite, comme match-api ; un thème n'a que des définitions.
      const theme = lireTheme(body.theme)
      const choixGrilles = theme ? CHOIX_DU_SERVEUR_PAR_DEFAUT : lireChoixDeGrilles(body.choixGrilles)
      database.invitations.push({ id: randomUUID(), hostId: playerId, guestId: targetId, pace, variante, theme, choixGrilles, createdAt: createdAt.toISOString(), expiresAt: new Date(createdAt.getTime() + invitationDuration).toISOString(), status: 'pending' })
      saveDatabase()
    }
    return sendJson(response, 200, lobbyState(playerId))
  }

  if (route === 'respond') {
    resolveExpired()
    const invitationId = typeof body.invitationId === 'string' ? body.invitationId : ''
    const decision = body.decision === 'accept' ? 'accept' : body.decision === 'decline' ? 'decline' : ''
    const invitation = database.invitations.find(candidate => candidate.id === invitationId && candidate.guestId === playerId && candidate.status === 'pending')
    if (!invitation || !decision) return sendJson(response, 404, { error: 'Cette invitation n’est plus disponible.' })
    if (decision === 'decline') invitation.status = 'declined'
    else {
      // Deux amis se sont choisis : leurs parties contre l'automate cèdent, même lancées.
      // Une partie contre quelqu'un ne cède pas, et l'invitation attend.
      const enCours = invitation.pace === 'realtime' ? [...activeMatches(invitation.hostId, 'realtime'), ...activeMatches(invitation.guestId, 'realtime')] : []
      if (enCours.some(partie => !partieAuto(partie)))
        return sendJson(response, 409, { error: 'Un des joueurs est déjà en partie.' })
      const match = createMatch(invitation.hostId, invitation.guestId, 'friend', invitation.pace, invitation.id, invitation.id, null, undefined, invitation.variante, invitation.choixGrilles)
      if (invitation.theme) match.themeChoisi = invitation.theme
      enCours.forEach(partie => cederLaPlace(partie, match.id))
      database.matches.push(match)
      invitation.status = 'accepted'
      invitation.matchId = match.id
    }
    saveDatabase()
    return sendJson(response, 200, lobbyState(playerId))
  }

  if (route === 'cancel') {
    const invitationId = typeof body.invitationId === 'string' ? body.invitationId : ''
    const invitation = database.invitations.find(candidate => candidate.id === invitationId && candidate.hostId === playerId && candidate.status === 'pending')
    if (!invitation) return sendJson(response, 404, { error: 'Cette invitation n’existe plus.' })
    invitation.status = 'cancelled'
    saveDatabase()
    return sendJson(response, 200, lobbyState(playerId))
  }

  if (route === 'search' || route === 'search/cancel') {
    resolveExpired()
    const variante = lireVariante(body.variante)
    const pace: MatchPace | '' = variante === 'chaine' || body.pace === 'realtime' ? 'realtime' : body.pace === 'async' ? 'async' : ''
    if (!pace) return sendJson(response, 400, { error: 'Rythme de partie invalide.' })
    // Les cases « Définitions » / « Ombres », comme server_matchmake_atomic (20261213200000).
    const choixGrilles = lireChoixDeGrilles(body.choixGrilles)
    if (route === 'search/cancel') {
      database.searches = database.searches.filter(search => search.playerId !== playerId || search.pace !== pace)
      saveDatabase()
      return sendJson(response, 200, lobbyState(playerId))
    }
    // Déjà en partie : « Rejouer » arrive après sa naissance, on la rend (20261104120000).
    const enCours = pace === 'realtime' ? activeMatches(playerId, 'realtime')[0] : undefined
    if (enCours) return sendJson(response, 200, { lobby: lobbyState(playerId), matchId: enCours.id })
    // Pas de plafond de parties illimitées : la production n'en a pas
    // (server_matchmake_atomic). Ce serveur en refusait une quatrième.
    const candidate = [...database.searches]
      .filter(search => search.playerId !== playerId && search.pace === pace && (search.variante ?? 'classique') === variante)
      .filter(search => choixCommun(search.choixGrilles ?? CHOIX_DU_SERVEUR_PAR_DEFAUT, choixGrilles) !== null)
      .filter(search => pace === 'async'
        || (Date.now() - new Date(search.updatedAt).getTime() < REALTIME_SEARCH_STALE_MS && activeMatches(search.playerId, 'realtime').length === 0))
      .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime())[0]
    // Les humains d'abord : personne en file, mais quelqu'un lit sa grille contre l'automate.
    const cedee = candidate || pace !== 'realtime' ? undefined : [...database.matches]
      .filter(match => partieAutoEnLecture(match, Date.now()) && (match.chaine ? 'chaine' : 'classique') === variante)
      .filter(match => choixCommun(match.choixDeGrilles ?? CHOIX_DU_SERVEUR_PAR_DEFAUT, choixGrilles) !== null)
      .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime())[0]
    const adversaireId = candidate?.playerId ?? cedee?.playerIds.find(id => id !== cedee.bot?.playerId)
    const origine = candidate ?? cedee
    if (adversaireId && origine) {
      // Tour sur mesure, demandé par l'appariement (e2e seulement) : un test qui
      // joue à l'écran a besoin que ses gestes tiennent dans le tour, quelle que
      // soit la charge de la machine. Borné pour qu'une valeur folle ne fige pas
      // une partie du serveur de test.
      const surMesure = Number(body.turnMs)
      const turnMs = Number.isFinite(surMesure) && surMesure > 0
        ? Math.min(Math.max(surMesure, 1_000), 10 * 60_000)
        : undefined
      const choixDeLAutre = candidate ? candidate.choixGrilles : cedee?.choixDeGrilles
      const enCommun = choixCommun(choixDeLAutre ?? CHOIX_DU_SERVEUR_PAR_DEFAUT, choixGrilles) ?? CHOIX_DU_SERVEUR_PAR_DEFAUT
      const match = createMatch(adversaireId, playerId, 'normal', pace, origine.id, null, null, turnMs, variante, enCommun)
      const souffle = Number(body.souffleMs)
      if (Number.isFinite(souffle) && souffle > 0) match.souffleMs = Math.min(souffle, 10_000)
      if (cedee) cederLaPlace(cedee, match.id)
      database.matches.push(match)
      database.searches = database.searches.filter(search => search.id !== candidate?.id && !(search.playerId === playerId && search.pace === pace))
      saveDatabase()
      return sendJson(response, 200, { lobby: lobbyState(playerId), matchId: match.id })
    }
    const existing = database.searches.find(search => search.playerId === playerId && search.pace === pace)
    if (!existing) {
      const createdAt = new Date().toISOString()
      database.searches.push({ id: randomUUID(), playerId, pace, variante, choixGrilles, createdAt, updatedAt: createdAt })
    } else {
      existing.updatedAt = new Date().toISOString()
      existing.variante = variante
      existing.choixGrilles = choixGrilles
    }
    saveDatabase()
    return sendJson(response, 200, { lobby: lobbyState(playerId), matchId: null })
  }

  const matchId = typeof body.matchId === 'string' ? body.matchId : ''
  // La partie avance d'abord, pour TOUTES les actions — un coup compris —,
  // comme `resolveRow` en tête de match-api : coup du bot, absence, tour échu
  // (passé la marge de l'envoi automatique). Jusqu'au 22/10/2026, ce serveur
  // l'épargnait au coup, et un coup envoyé à la main entre la marge manuelle et
  // la marge automatique était JOUÉ ; la production le refuse.
  resolveExpired()
  const match = database.matches.find(candidate => candidate.id === matchId && candidate.playerIds.includes(playerId))
  if (!match) return sendJson(response, 404, { error: 'Partie introuvable.' })
  if (preparerChevalets(match)) {
    match.updatedAt = new Date().toISOString()
    saveDatabase()
  }

  const requestedTurnNumber = Number(body.turnNumber)
  // Les lettres posées au fil du tour (16/10/2026) : `brouillonRecevable` de
  // match-api (matchDrafts.ts). Rangées à part ; l'adversaire n'en reçoit que les lettres (`enDirectPour`).
  if (route === 'draft') {
    const version = Number(body.version)
    if (!Number.isSafeInteger(version) || version <= 0) return sendJson(response, 400, { error: 'Brouillon invalide.' })
    if (!brouillonAccepte(match, playerId, requestedTurnNumber, recuA)) return sendJson(response, 200, { ok: false })
    // Un brouillon plus ancien que celui déjà reçu est IGNORÉ, en silence : la
    // production répond `{ ok: true }` quoi que garde `server_save_match_draft`.
    // Ce serveur répondait `{ ok: false }`, une réponse que le jeu ne donne pas.
    const precedent = match.brouillons?.[playerId]
    const plusRecent = !precedent || precedent.turnNumber < match.turnNumber || (precedent.turnNumber === match.turnNumber && precedent.version < version)
    if (plusRecent) {
      const placements = filtrerCoup(match, playerId, Array.isArray(body.placements) ? body.placements : [])
      match.brouillons = { ...(match.brouillons ?? {}), [playerId]: { turnNumber: match.turnNumber, version, placements, receivedAt: recuA } }
      saveDatabase()
    }
    return sendJson(response, 200, { ok: true })
  }

  // Le duel en chaîne : `jugerLettre` de match-api. Avant le contrôle du tour : une
  // lettre renvoyée après la fin du tour reçoit encore son verdict.
  if (route === 'lettre') {
    const demande = lireDemandeDeLettre(body)
    if (!demande) return sendJson(response, 400, { error: 'Lettre invalide.' })
    const reponse = poserLettre(match, playerId, demande, recuA)
    saveDatabase()
    return sendJson(response, 200, reponse)
  }

  if (route === 'turn' && match.lastTurn?.playerId === playerId && match.lastTurn.turnNumber === requestedTurnNumber) {
    return sendJson(response, 200, { match: publicMatch(match), result: match.lastTurn })
  }
  if (match.status !== 'active') return sendJson(response, 409, { error: 'Cette partie est terminée.', match: publicMatch(match) })

  // « Je suis là » : `acknowledgePresence` de match-api.
  if (route === 'present') {
    if (confirmerPresence(match, playerId)) saveDatabase()
    return sendJson(response, 200, { match: publicMatch(match) })
  }

  if (route === 'forfeit') {
    terminer(match, match.playerIds.find(id => id !== playerId) ?? null, 'forfeit')
    saveDatabase()
    return sendJson(response, 200, publicMatch(match))
  }

  if (match.currentPlayerId !== playerId) return sendJson(response, 409, { error: 'Ce n’est pas ton tour.', match: publicMatch(match) })
  if (!tourOuvert(Date.now(), new Date(match.turnStartedAt).getTime(), match)) {
    return sendJson(response, 409, { error: 'Le prochain tour commence après les résultats.', match: publicMatch(match) })
  }

  // Le premier geste coupe la lecture (lectureCoupee.ts de match-api) : `commencer`, et
  // tout indice, mélange ou validation arrivé pendant la lecture.
  const lectureCoupee = estUnGeste(route, body.automatic === true) && couperLaLectureLocale(match, playerId, Date.now())
  if (route === 'commencer') {
    if (lectureCoupee) saveDatabase()
    return sendJson(response, 200, { match: publicMatch(match) })
  }

  if (route === 'hint' && match.calme) {
    if (!indiceAuCalme(match, playerId)) return sendJson(response, 409, { error: 'Aucun indice disponible.' })
    match.updatedAt = new Date().toISOString()
    saveDatabase()
    return sendJson(response, 200, publicMatch(match))
  }

  if (match.chaine && (route === 'hint' || route === 'reroll')) return sendJson(response, 409, { error: 'Pas d’indice ni de relance dans une partie en chaîne.' })

  // L'indice et le mélange vivent EN LIGNE dans `index.ts` de match-api, qui ne
  // s'importe pas (il démarre `Deno.serve`). Ils sont donc suivis pas à pas, avec
  // les fonctions de la production : même tirage (`fnv1a` de l'identifiant et du
  // tour), même fin de grille (`neededLetters`), même vainqueur
  // (`vainqueurAuxPoints`), même chevalet (`refill`).
  if (route === 'hint') {
    if (!canUseHint(match.hintUsed[playerId])) return sendJson(response, 409, { error: 'Ton indice a déjà été utilisé.' })
    const pendingPlacements = filtrerCoup(match, playerId, Array.isArray(body.placements) ? body.placements : [])
    const rack = match.racks[playerId] ?? []
    // La même règle que match-api, sans oracle gratuit (audit du 12/11/2026, n° 7).
    const candidates = hintCandidatesForRequest(grilleDeRegles(match), rack, Object.keys(match.board).map(Number), pendingPlacements)
    if (!candidates.length) return sendJson(response, 409, { error: 'Aucun indice disponible.' })
    const selected = candidates[fnv1a(`${match.id}:${match.turnNumber}:hint`) % candidates.length]
    match.hint = { playerId, cellIndex: selected.cellIndex, letter: selected.letter, turnNumber: match.turnNumber }
    match.hintUsed[playerId] = indicesUtilises(match.hintUsed[playerId]) + 1
    match.board[selected.cellIndex] = { letter: selected.letter, playerId }
    const hintedLetterIndex = rack.indexOf(selected.letter)
    match.racks[playerId] = hintedLetterIndex < 0 ? rack : rack.filter((_, index) => index !== hintedLetterIndex)
    match.updatedAt = new Date().toISOString()
    if (lettresRestantes(match).length === 0) terminer(match, vainqueurAuxPoints(match), 'completed')
    else preparerChevalets(match)
    saveDatabase()
    return sendJson(response, 200, publicMatch(match))
  }

  if (route === 'reroll') {
    if (!canUseReroll({ alreadyUsed: Boolean(match.rerollUsed[playerId]), pendingPlacements: 0, hintActive: Boolean(match.hint) })) {
      return sendJson(response, 409, { error: 'Le mélange n’est plus disponible.' })
    }
    const currentRack = match.racks[playerId] ?? []
    match.letterBag = [...(match.letterBag ?? []), ...currentRack]
    match.rerollUsed[playerId] = true
    match.racks[playerId] = remplirChevalet(match, playerId, [], currentRack)
    match.updatedAt = new Date().toISOString()
    saveDatabase()
    return sendJson(response, 200, publicMatch(match))
  }

  if (route !== 'turn') return sendJson(response, 404, { error: 'Action inconnue.' })
  // Le coup, pas à pas comme l'action `turn` d'index.ts (en ligne, non importable).
  if (requestedTurnNumber !== match.turnNumber) {
    return sendJson(response, 409, { error: 'Ce tour est déjà terminé.', match: publicMatch(match) })
  }
  const valid = filtrerCoup(match, playerId, Array.isArray(body.placements) ? body.placements : [])
  const hasPlacedHint = match.hint?.playerId === playerId && match.hint.turnNumber === match.turnNumber
  const automatic = body.automatic === true
  const submissionGrace = automatic ? AUTOMATIC_TURN_SUBMIT_GRACE_MS : TURN_SUBMIT_GRACE_MS
  const turnEndsAt = new Date(match.turnEndsAt).getTime()
  if (automatic && valid.length === 0 && Date.now() < turnEndsAt) {
    return sendJson(response, 409, {
      error: 'Le tour est toujours en cours.',
      code: 'TURN_STILL_ACTIVE',
      match: publicMatch(match),
    })
  }
  // Trop tard, ou rien d'envoyé à 00:00 : les lettres du brouillon reçu pendant
  // le tour, s'il y en a, plutôt qu'un tour manqué. Un coup ENVOYÉ À LA MAIN
  // trop tard coûte le tour sans compter comme une absence (`absence: automatic`).
  if (match.chaine) fermerChaine(match, { echu: automatic || recuA >= turnEndsAt + TURN_SUBMIT_GRACE_MS, absence: automatic })
  else if (recuA >= turnEndsAt + submissionGrace || (automatic && valid.length === 0 && !hasPlacedHint)) {
    cloreTourEchu(match, { absence: automatic })
  } else jouerCoup(match, playerId, valid)
  saveDatabase()
  return sendJson(response, 200, { match: publicMatch(match), result: match.lastTurn })
}
