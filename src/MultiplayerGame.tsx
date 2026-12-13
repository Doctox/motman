import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowLeft, Check, Hourglass, Lightbulb, Settings, Shuffle, Wifi } from 'lucide-react'
import './styles.css'
import { startAdaptivePolling } from './adaptivePolling'
import { assetUrl } from './assetUrl'
import { addCounters, countersFromTurn, questsJustCompleted, type LiveCounters } from './questLiveProgress'
import { loadQuestBoard } from './questBoardState'
import { QuestAchieved } from './game/QuestAchieved'
import { BoardScoreEffects } from './BoardScoreEffects'
import { BoardWordHighlight, type BoardWordHighlightState } from './BoardWordHighlight'
import { ClueZoom } from './ClueZoom'
import { ImageDeLaDefinition } from './game/ImageDeLaDefinition'
import { loadPlayerCosmetics } from './cosmetics'
import { GameOptionsOverlay, ReportPlayerOverlay } from './GameOverlays'
import { canUseHint, canUseReroll, gameWordCellIndexes, indicesRestants, INDICES_PAR_PARTIE, jouableEnLecture, REWARD_EFFECT_LIFETIME_MS } from './gameRules'
import type { ClueEntry, GeneratedGrid } from './generator'
import { matchStateFromConflict } from './matchConflict'
import { envoyerEmote, lancerPartiePlus,
  acknowledgeMatchResult, cancelMatchInvitation, commencerLeTour, confirmMatchPresence, createInstantMatch, forfeitMatch, loadMatch, loadMatchLobby, playMatchTurn,
  poserLettreDeChaine, requestMatchHint, rerollMatchRack, respondToMatchInvitation,
  type MatchInvitation, type MatchState, type MatchTurn, type ReponseDeLettre,
  type MatchPace, type RythmeChoisi,
} from './matches'
import { subscribeToMenuUpdates } from './menuRealtime'
import { resultInvitationPollDelay } from './menuSyncPolicy'
import { MatchInvitationPanel } from './menu/MatchActivityPanels'
import { clearDeliveredPushNotifications } from './nativePushNotifications'
import { noteServerTime, serverNow } from './serverClock'
import { loadPlayerIdentity, playerInitials } from './playerIdentity'
import { loadPlayerProgress } from './playerProgress'
import { phraseDuPremierTour } from './game/gameDisplay'
import { nomDuTitre } from './titleNames'
import { presenceHeartbeatDelay } from './presencePolicy'
import { RankedMatchPausedOverlay } from './RankedReadyOverlay'
import { createMatchRackTiles, reconcileRackPlacements, type RackTile } from './rackTiles'
import { haptic, ladderFor, motionReduced, playEffect, preparerLeSon } from './sensoryPreferences'
import { reportPlayer, setSocialPresence } from './social'
import { useDragGhost } from './useDragGhost'
import { DuelPlayer, LeaveMatchPanel, recordDailyAbandon, ResultPanel, type EtatRevanche } from './game/DuelPresentation'
import { compactClue, sameNumberRecord } from './game/gameDisplay'
import { lettresGardeesApresConflit } from './game/brouillonDuTour'
import { useBrouillonDuTour } from './game/useBrouillonDuTour'
import { useSynchroDePartie } from './game/useSynchroDePartie'
import { useClueAutoFit } from './game/clueAutoFit'
import { aimPoint, cellAtPoint, measureCells, SEUIL_GLISSER_PX, type CellBox } from './game/dropTargeting'
import { FINAL_GRID_COMPLETION_HOLD_MS, matchPresentationPhase } from './game/matchPresentation'
import { fenetreDuCoupFrais, openingScores, planTurnSteps, revealRemainingMs, revelationDepassee, turnStepDelayMs, type TurnStep } from './game/turnChoreography'
import { appliquerEvenementDeChaine, chevaletStable, etapesDeChaine, fusionnerReponseDeLettre, ligneDeChaine, nouveautesDeChaine, numeroSuivant, PAS_LE_PLUS_COURT_MS, pasAvantLeTourSuivant, pasDeLaChaine, placeLiberee, REGLE_DE_LA_CHAINE, rythmeDeLaPartie, SECONDES_DU_TOUR_DE_CHAINE, statutDeFinDeTour, tourClos, tourEnCours, type AvisDeLettre, type EvenementDeChaine, type VuDeLaChaine } from './game/chaineDuTour'
import { StableBoardLetters } from './game/StableBoardLetters'
import { enDirectLePlusRecent, lettresDeLAdversaire, type EnDirect } from './game/lettresEnDirect'
import { useLettresUneAUne } from './game/useLettresUneAUne'
import { IDLE_ASSIST_DELAY_MS, idleAssistCue } from './game/idleAssist'
import { acknowledgedAfter, stillTherePrompt } from './game/stillThere'
import { StillThereDialog } from './game/StillThereDialog'
import { RankedSeekerDialog } from './game/RankedSeekerDialog'
import { TurnTimer, useTurnPhase } from './game/TurnTiming'
import { useReadingWindow } from './game/ReadingWindow'
import { prechargerRecompense } from './game/matchRewardPrefetch'
import { useEmotesDeLaPartie } from './game/EmotesPartie'
import { nomAffiche } from './menu/themeApparence'
import { lireAbonnement } from './abonnement'
import { estPartieGuidee } from './partieGuidee/partieGuidee'
import { CoachGuide } from './partieGuidee/CoachGuide'
import { FinDeLaPartieGuidee, premierLancement, terminerLeTutoriel } from './partieGuidee/FinDeLaPartieGuidee'
import { noterPremierPas } from './premiersPas'

export { LeaveMatchPanel } from './game/DuelPresentation'
export { StableBoardLetters } from './game/StableBoardLetters'

type Tile = RackTile
type ScoreEffect = { id: string; kind: 'letter' | 'word'; label: string; owner: 'player' | 'bot'; cellIndex: number }
type RackBonusEffect = { id: string; points: number; owner: 'player' | 'bot' }
type HintFlight = { letter: string; cellIndex: number; fromX: number; fromY: number; deltaX: number; deltaY: number }

const TURN_READY_DURATION_MS = 1_800
/** Le temps pendant lequel « Temps écoulé » ou « Tour passé » restent lisibles. */
const EMPTY_TURN_NOTICE_MS = 2_500
let multiplayerEffectSequence = 0

/**
 * La carte verte (ou dorée pour l'adversaire) dit déjà à qui c'est le tour, et les
 * points s'affichent sur la grille : l'étiquette sous le chrono ne reste visible
 * que pour ce qu'aucun autre signe ne montre — un tour expiré ou passé, une
 * pause, la fin. Le reste est lu aux lecteurs d'écran mais masqué à l'œil, ce
 * qui libère la place prise sous le bandeau (demande du propriétaire, 14/09/2026).
 */
export function isRoutineTurnStatus(status: string): boolean {
  return !/Tour terminé|n’a pas joué|Tour passé| passe$|pause|terminée/.test(status)
}

export function MultiplayerGameScreen({ matchId, onExit, onHome, onEpicerie, onPaceChange, onRejoindreClasse, onOuvrirPartie, onRejouer, onRejouerClassee }: {
  matchId: string
  /** L'écran de fin : « Ouvrir » le panier offert, à l'Épicerie (02/11/2026). */
  onEpicerie?: () => void
  /** L'écran de fin : « Rejouer » relance la même recherche (N3, 22/10/2026). */
  onRejouer?: (rythme: RythmeChoisi) => void
  /** L'écran de fin d'une classée : « Rejouer en classée » (C2, 22/10/2026). */
  onRejouerClassee?: () => void
  /**
   * Accepter une invitation reçue sur l'écran de fin de partie : l'application
   * ouvre directement la nouvelle partie (App.tsx). C'est la revanche — et
   * jusqu'au 26/09/2026, elle obligeait à se déconnecter pour la voir.
   */
  onOuvrirPartie?: (matchId: string) => void
  onExit: () => void
  onHome: () => void
  /**
   * « Rejoindre » depuis la fenêtre « un joueur cherche une partie classée » :
   * l'application quitte l'écran de jeu et ouvre le classé. La partie en cours
   * n'est close qu'une fois le match classé RÉELLEMENT ouvert (App.tsx) — si
   * personne n'apparie ce joueur, il la retrouve intacte.
   */
  onRejoindreClasse?: () => void
  /**
   * Rythme de la partie ouverte, remonté à l'application.
   *
   * `App` ne connaît que l'identifiant du match, et il a besoin du rythme pour
   * décider s'il faut solder cette partie quand un match classé démarre : une
   * partie en temps limité est perdue de toute façon, une partie en 24 h attend
   * tranquillement le retour du joueur. Voir `sacrificeRef` dans App.tsx.
   */
  onPaceChange?: (pace: MatchPace | null) => void
}) {
  const identity = useRef(loadPlayerIdentity())
  const playerId = identity.current.playerId
  // LA PARTIE GUIDÉE (src/partieGuidee, 11/11/2026) : le vrai écran, un guide par-dessus,
  // et un moteur dans le téléphone à la place de match-api.
  const guidee = estPartieGuidee(matchId)
  const playerCosmetics = useRef(loadPlayerCosmetics(playerId))
  const myLevel = useMemo(() => loadPlayerProgress(playerId).level, [playerId])
  // La toute première partie (N6, 22/10/2026) : une phrase par tour au-dessus du
  // chevalet, à la place de la ligne vide. Lue au début : elle reste la première
  // jusqu'au bout, même si l'XP arrive entre-temps.
  const premiereVraiePartie = useMemo(() => !guidee && loadPlayerProgress(playerId).lifetimeXp === 0, [guidee, playerId])
  // Les titres portés, sous les pseudos (12/10/2026) : le catalogue vient avec
  // la progression du joueur, celui de l'adversaire avec son profil public.
  const titres = useMemo(() => {
    const progression = loadPlayerProgress(playerId)
    return { catalogue: progression.titles, mien: nomDuTitre(progression.equippedTitleId, progression.titles) }
  }, [playerId])
  const [match, setMatch] = useState<MatchState | null>(null)
  const [grid, setGrid] = useState<GeneratedGrid | null>(null)
  const pace = match?.pace ?? null
  // Le moteur de son se prépare pendant un temps mort, pas au premier toucher.
  useEffect(() => {
    const attente = window.setTimeout(preparerLeSon, 1200)
    return () => window.clearTimeout(attente)
  }, [])
  useEffect(() => {
    onPaceChange?.(pace)
    return () => onPaceChange?.(null)
  }, [onPaceChange, pace])
  const fitBoardRef = useClueAutoFit()
  const [provisional, setProvisional] = useState<Record<number, Tile>>({})
  const [enDirect, setEnDirect] = useState<EnDirect | null>(null)
  // DUEL EN CHAÎNE (02/11/2026, game/chaineDuTour.ts). Une lettre à la fois : elle
  // reste posée, en attente, jusqu'au verdict du serveur, et l'écran le dit si ça traîne.
  const lettreEnRoute = useRef(false)
  // Les lettres posées qui attendent leur verdict, dans l'ordre. La première est en route.
  const lettresEnAttente = useRef<Array<{ tile: Tile; cellIndex: number; partieA: number }>>([])
  const [lettreEnVol, setLettreEnVol] = useState(false)
  const [avisDeLettre, setAvisDeLettre] = useState<AvisDeLettre>(null)
  const chaineVue = useRef<VuDeLaChaine | null>(null)
  // Les lettres de l'autre qui attendent leur tour à l'écran (montrerLaFile).
  const [lettresRetenues, setLettresRetenues] = useState<ReadonlySet<number>>(() => new Set())
  // Sa chaîne, à ce que l'écran en a montré : tant que la file tourne, `match` a de l'avance.
  const [chaineDeLaFile, setChaineDeLaFile] = useState<number | null>(null)
  const fileDeLaChaine = useRef<Array<{ etape: TurnStep; hauteur: number; lettres: number }>>([])
  const minuteurDeLaFile = useRef<number | null>(null)
  const pasDeLaFile = useRef(PAS_LE_PLUS_COURT_MS)
  const dernierLotDeLaChaine = useRef<number | null>(null)
  const apresLaFile = useRef<(() => void) | null>(null)
  const chevaletDeChaine = useRef<Tile[]>([])
  const [selected, setSelected] = useState<Tile | null>(null)
  // `x0`/`y0` : le point de contact brut ; `glisse` : le doigt a dépassé
  // SEUIL_GLISSER_PX. Avant, c'est un toucher, et le clic fait le reste.
  const [drag, setDrag] = useState<{ tile: Tile; origin: 'rack' | number; pointerId: number; x: number; y: number; x0: number; y0: number; glisse: boolean } | null>(null)
  const [dropTarget, setDropTarget] = useState<number | null>(null)
  const [status, setStatus] = useState('Connexion à la partie…')
  // Jusqu'à quand l'annonce d'un tour vide (« Temps écoulé », « X passe »)
  // doit rester à l'écran : le tour suivant arrive dans le même rendu, et
  // l'effet de statut l'écrasait avant qu'on ait pu la lire (relevé le 19/09/2026).
  const emptyTurnNoticeUntil = useRef(0)
  const initialTitle = useRef(document.title)
  const [resolving, setResolving] = useState(false)
  // Joueur dont on révèle le coup, lettre par lettre. Sa carte reste allumée
  // pendant la révélation : sans cela, aucune des deux ne l'était au moment
  // précis où l'on regarde l'adversaire — ou le bot — jouer.
  const [revealingPlayerId, setRevealingPlayerId] = useState<string | null>(null)
  const [wrongCells, setWrongCells] = useState<Set<number>>(new Set())
  const [revealedWrong, setRevealedWrong] = useState<Record<number, string>>({})
  const [greenCells, setGreenCells] = useState<Set<number>>(new Set())
  const [orangeCells, setOrangeCells] = useState<Set<number>>(new Set())
  const [autoHintCell, setAutoHintCell] = useState<number | null>(null)
  const [hintFlight, setHintFlight] = useState<HintFlight | null>(null)
  const [hintRequesting, setHintRequesting] = useState(false)
  const [rerollRequesting, setRerollRequesting] = useState(false)
  const [rackRolling, setRackRolling] = useState(false)
  const [scoreEffects, setScoreEffects] = useState<ScoreEffect[]>([])
  const [rackBonusEffect, setRackBonusEffect] = useState<RackBonusEffect | null>(null)
  const [wordHighlight, setWordHighlight] = useState<BoardWordHighlightState | null>(null)
  const [leaveOpen, setLeaveOpen] = useState(false)
  // L'info du bonus de chevalet, dépliée au doigt : le `title` d'un `span` ne
  // s'affiche jamais sur téléphone, et personne ne pouvait apprendre la règle.
  const [bonusExplique, setBonusExplique] = useState(false)
  // « Un joueur cherche une partie classée », pendant la partie (20/09/2026).
  // L'écran de jeu ne lit pas le menu : il s'abonne au réveil que le serveur
  // envoie quand une recherche s'ouvre, et ne va chercher l'état du menu QUE
  // dans ce cas — jamais dans le sondage de partie, qui est le chemin chaud.
  const [classeCherche, setClasseCherche] = useState(false)
  const classeRefuse = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [displayedScores, setDisplayedScores] = useState<Record<string, number>>({})
  const [turnAlert, setTurnAlert] = useState(false)
  // Le joueur immobile : `activite` avance d'un cran à chaque geste et relance
  // l'attente, `inactif` s'allume quand elle arrive au bout. Voir game/idleAssist.ts.
  const [activite, setActivite] = useState(0)
  const [inactif, setInactif] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [expandedClue, setExpandedClue] = useState<ClueEntry | null>(null)
  // La case d'où la définition s'agrandit, et où elle retourne (H4).
  const [origineDefinition, setOrigineDefinition] = useState<DOMRect | null>(null)
  // « Tu es toujours là ? » : le compte de tours manqués déjà confirmé par le
  // joueur, et le tour auquel il a ouvert la partie (voir game/stillThere.ts).
  const [stillThereAck, setStillThereAck] = useState(0)
  /** Le tour dont la réponse « Je suis là » est en cours d'envoi, s'il y en a une. */
  const [presenceEnvoi, setPresenceEnvoi] = useState<number | null>(null)
  const openingTurn = useRef<{ matchId: string; turnNumber: number } | null>(null)
  // « Quête accomplie » : annoncé au coup qui la termine, jamais payé ici.
  // Voir questLiveProgress.ts — le serveur reste seul à compter pour de vrai.
  const questCounters = useRef<LiveCounters>({})
  /** Les tours déjà comptés, pour n'en compter aucun deux fois. */
  const questsComptes = useRef(new Set<string>())
  const [questDone, setQuestDone] = useState<{ cle: number; titre: string } | null>(null)
  // Les emotes MotMan+ : l'abonnement est lu une fois ; le serveur le revérifiera à l'envoi.
  const [abonnePlus] = useState(() => lireAbonnement(Boolean(identity.current.admin), identity.current.couleurPseudo ?? null))
  const emotes = useEmotesDeLaPartie(matchId, abonnePlus.actif, emote => void envoyerEmote(playerId, matchId, emote))

  const seenTurn = useRef<string | null>(null)
  const animationTimer = useRef<number | null>(null)
  const hintFlightTimer = useRef<number | null>(null)
  const hintLandingTimer = useRef<number | null>(null)
  const alive = useRef(true)
  const matchRef = useRef<MatchState | null>(null)
  const provisionalRef = useRef<Record<number, Tile>>({})
  const resolvingRef = useRef(false)
  const submittedTurns = useRef(new Set<number>())
  /** Mon dernier envoi : son tour et son instant, pour reconnaître un coup frais. */
  const derniereValidation = useRef<{ tour: number; a: number } | null>(null)
  const submitTurnRef = useRef<(automatic?: boolean) => void>(() => undefined)
  // Le tour déjà relancé une fois après un conflit (game/brouillonDuTour.ts).
  const relanceApresConflit = useRef<string | null>(null)
  const wasMyTurn = useRef(false)
  const turnAlertTimer = useRef<number | null>(null)
  const rerollTimer = useRef<number | null>(null)
  const rackBonusTimer = useRef<number | null>(null)
  const opponentNameRef = useRef('Ton adversaire')
  const hintRequestingRef = useRef(false)
  const loadedGridId = useRef<string | null>(null)
  // Grille des ombres : la même grille, des images un peu plus en couleur à chaque tour.
  const cleDeGrilleChargee = useRef<string | null>(null)

  const assignedToMe = match?.status === 'active' && !match.pause && match.currentPlayerId === playerId
  const turnPhase = useTurnPhase(match)
  // La fenêtre de lecture avant le premier tour, 30 s depuis le 19/09/2026 (game/ReadingWindow.tsx).
  const lectureRestante = useReadingWindow(match)
  // Trois appuis sur le chronometre ouvrent le releve d'affichage (temporaire).
  // On joue pendant la lecture du premier tour ; le premier geste la coupe (gameRules.ts, 23/11/2026).
  const turnHasStarted = turnPhase.started || Boolean(assignedToMe && match && jouableEnLecture(match))
  const isMyTurn = Boolean(assignedToMe && turnHasStarted && !turnPhase.expired)
  // « À toi » ne bloque plus la saisie (15/10/2026, A4) : il prenait 1,8 s sur
  // les 45 du joueur, que le serveur en ligne ne lui rendait pas.
  const canAct = Boolean(isMyTurn && !match?.pause)
  // La carte allumée suit la révélation seulement pendant qu'elle a lieu : un nom
  // resté en mémoire après une révélation interrompue allumait la carte de
  // l'adversaire pendant tout mon tour (15/10/2026, F1).
  const revelationEnCours = resolving ? revealingPlayerId : null
  const isAsync = match?.pace === 'async'
  const opponent = match?.players.find(player => player.playerId !== playerId)
  const opponentId = match?.playerIds.find(id => id !== playerId) ?? ''
  const opponentName = match?.bot?.displayName ?? opponent?.displayName ?? 'Ton adversaire'
  // Le niveau de tout adversaire, humain ou non : ne l'afficher que pour le bot le trahissait.
  const opponentLevel = opponent?.level ?? match?.bot?.level
  const { ghostRef, moveGhost, stopGhost } = useDragGhost()
  opponentNameRef.current = opponentName
  const enChaine = Boolean(match?.chaine)
  const rack = useMemo<Tile[]>(() => {
    if (!enChaine) return createMatchRackTiles(match?.racks[playerId] ?? [], match?.turnNumber ?? 0)
    chevaletDeChaine.current = chevaletStable(chevaletDeChaine.current, match?.racks[playerId] ?? [])
    return chevaletDeChaine.current
  }, [enChaine, match?.racks, match?.turnNumber, playerId])
  const placedIds = useMemo(() => new Set(Object.values(provisional).map(tile => tile.id)), [provisional])
  const focusedWordCells = useMemo(() => {
    if (!expandedClue || !grid) return new Set<number>()
    const word = grid.words.find(candidate => candidate.id === expandedClue.wordId)
    if (!word) return new Set<number>()
    return new Set(gameWordCellIndexes(grid, word))
  }, [expandedClue, grid])
  // La fiche se pose en bas, sauf si le mot touche les deux dernières rangées (P1).
  const ficheEnHaut = Boolean(grid && [...focusedWordCells].some(index => Math.floor(index / grid.columns) >= grid.rows - 2))
  // UNE PARTIE ENTRE HUMAINS PREND LE DESSUS (20261104120000). Celle-ci en était à la
  // lecture de la grille, personne n'y a joué : on part dans l'autre sans écran de fin,
  // et sans un mot. Un sondage peut arriver pendant le changement d'écran, d'où le `ref`.
  const partieQuittee = useRef(false)
  const partirSiRemplacee = (next: MatchState): boolean => {
    if (!next.remplaceePar) return false
    if (!partieQuittee.current) {
      partieQuittee.current = true
      onOuvrirPartie?.(next.remplaceePar)
    }
    return true
  }

  const applyMatchState = (next: MatchState) => {
    if (partirSiRemplacee(next)) return
    noteServerTime(next.serverTime)
    const current = matchRef.current
    if (openingTurn.current?.matchId !== next.id) openingTurn.current = { matchId: next.id, turnNumber: next.turnNumber }
    if (current?.id === next.id) {
      const nextUpdatedAt = new Date(next.updatedAt).getTime()
      const currentUpdatedAt = new Date(current.updatedAt).getTime()
      const containsNewBoardCell = Object.keys(next.board).some(cellIndex => !current.board[Number(cellIndex)])
      if (nextUpdatedAt === currentUpdatedAt && !containsNewBoardCell) return
      if (nextUpdatedAt < currentUpdatedAt && !containsNewBoardCell) return
    }
    const freshest = !current || current.id !== next.id || new Date(next.updatedAt).getTime() > new Date(current.updatedAt).getTime() ? next : current
    // Confirmed cells are append-only. Merge both snapshots so a slower poll
    // can never hide a validation that a newer response has already revealed.
    const merged = current?.id === next.id ? { ...freshest, board: { ...current.board, ...next.board } } : freshest
    matchRef.current = merged
    setMatch(merged)
    // Grille des ombres : la réponse à son propre coup porte déjà les images du tour
    // suivant. Sans ce rechargement, le sondage d'après répond « rien de neuf », et
    // l'écran de celui qui vient de jouer gardait ses images d'avant un tour de plus.
    if (freshest === next && next.grid && next.cleDeGrille && loadedGridId.current === next.gridId && next.cleDeGrille !== cleDeGrilleChargee.current) {
      cleDeGrilleChargee.current = next.cleDeGrille
      setGrid(next.grid)
    }
  }

  const showEffect = (effect: Omit<ScoreEffect, 'id'>) => {
    const created = { ...effect, id: `duel-score-${multiplayerEffectSequence++}` }
    setScoreEffects(current => [...current, created])
    window.setTimeout(() => setScoreEffects(current => current.filter(item => item.id !== created.id)), REWARD_EFFECT_LIFETIME_MS)
  }

  const showRackBonusEffect = (points: number, owner: 'player' | 'bot') => {
    if (rackBonusTimer.current !== null) window.clearTimeout(rackBonusTimer.current)
    const created = { id: `rack-bonus-${multiplayerEffectSequence++}`, points, owner }
    setRackBonusEffect(created)
    rackBonusTimer.current = window.setTimeout(() => {
      setRackBonusEffect(current => current?.id === created.id ? null : current)
      rackBonusTimer.current = null
    }, REWARD_EFFECT_LIFETIME_MS)
  }

  const stopAnimationTimer = () => {
    if (animationTimer.current !== null) window.clearTimeout(animationTimer.current)
    animationTimer.current = null
  }

  // Tout geste de jeu remet l'horloge d'inactivité à zéro : choisir une lettre,
  // l'attraper, la poser, la reprendre, agrandir une définition, demander une
  // aide. Ce que le joueur regarde sans y toucher, lui, ne compte pas.
  const noterActivite = () => { setInactif(false); setActivite(compte => compte + 1) }

  const updateProvisional = (updater: (current: Record<number, Tile>) => Record<number, Tile>) => {
    setProvisional(current => {
      const next = updater(current)
      // Keep the transport snapshot synchronous with the last pointer/click
      // event. A timeout firing in the same frame must submit that placement.
      provisionalRef.current = next
      return next
    })
  }

  const peindreEtape = (step: TurnStep, owner: 'player' | 'bot', hauteur: number) => {
    // Au calme (15/10/2026, A5 et A6) : une erreur ne vibre plus, et celles de
    // l'adversaire restent chez lui, sans son ni vibration sur MON téléphone.
    // Ses bons coups gardent leurs sons doux ; seules mes mains vibrent.
    if (step.kind === 'wrong') {
      setGreenCells(new Set()); setOrangeCells(new Set()); setWordHighlight(null)
      setWrongCells(new Set([step.cellIndex]))
      setRevealedWrong({ [step.cellIndex]: step.letter })
      setStatus(owner === 'player' ? `${step.letter} n’est pas ici` : `${opponentNameRef.current} essaie ${step.letter}`)
      if (owner === 'player') playEffect('error')
    } else if (step.kind === 'correct') {
      setWrongCells(new Set()); setRevealedWrong({}); setWordHighlight(null)
      if (owner === 'player') setGreenCells(new Set([step.cellIndex])); else setOrangeCells(new Set([step.cellIndex]))
      showEffect({ kind: 'letter', label: `+${step.points}`, owner, cellIndex: step.cellIndex })
      playEffect('score', { transpose: hauteur })
      if (owner === 'player') haptic(10)
      setStatus(owner === 'player' ? `Lettre correcte · +${step.points}` : `${opponentNameRef.current} marque +${step.points}`)
    } else if (step.kind === 'word') {
      setGreenCells(new Set()); setOrangeCells(new Set()); setWrongCells(new Set()); setRevealedWrong({})
      setWordHighlight({ cells: new Set(step.cells), owner, direction: step.direction })
      showEffect({ kind: 'word', label: `+${step.points}`, owner, cellIndex: step.cellIndex })
      playEffect('word', { transpose: hauteur })
      if (owner === 'player') haptic([14, 28, 14])
      setStatus(`Mot terminé · +${step.points}`)
    } else {
      setGreenCells(new Set()); setOrangeCells(new Set()); setWrongCells(new Set()); setRevealedWrong({}); setWordHighlight(null)
      showRackBonusEffect(step.points, owner)
      playEffect('word', { transpose: hauteur })
      setStatus(`Chevalet complet · +${step.points}`)
    }
  }

  const effacerLaChaineDansUnInstant = () => {
    animationTimer.current = window.setTimeout(() => {
      setGreenCells(new Set()); setOrangeCells(new Set()); setWordHighlight(null)
      animationTimer.current = null
    }, 800)
  }

  const terminerLaFile = () => {
    const partie = matchRef.current
    if (partie) setDisplayedScores(current => sameNumberRecord(current, partie.scores) ? current : partie.scores)
    setChaineDeLaFile(null)
    const apres = apresLaFile.current
    apresLaFile.current = null
    apres?.()
  }

  /**
   * LES LETTRES DE L'AUTRE ARRIVENT UNE À UNE, même quand le réseau les apporte ensemble
   * (game/chaineDuTour.ts). `match` reste la vérité : seul l'écran les retient un instant.
   */
  const montrerLaFile = () => {
    minuteurDeLaFile.current = null
    const suivante = fileDeLaChaine.current.shift()
    if (!suivante) { terminerLaFile(); return }
    const { etape, hauteur, lettres } = suivante
    stopAnimationTimer()
    peindreEtape(etape, 'bot', hauteur)
    setChaineDeLaFile(lettres)
    if (etape.kind === 'correct') setLettresRetenues(avant => { const reste = new Set(avant); reste.delete(etape.cellIndex); return reste })
    const adversaire = matchRef.current?.playerIds.find(id => id !== playerId)
    if (adversaire) setDisplayedScores(current => ({ ...current, [adversaire]: (current[adversaire] ?? 0) + etape.points }))
    effacerLaChaineDansUnInstant()
    minuteurDeLaFile.current = window.setTimeout(montrerLaFile, fileDeLaChaine.current.length ? pasDeLaFile.current : PAS_LE_PLUS_COURT_MS)
  }

  const viderLaFile = () => {
    if (minuteurDeLaFile.current !== null) window.clearTimeout(minuteurDeLaFile.current)
    minuteurDeLaFile.current = null
    fileDeLaChaine.current = []
    setLettresRetenues(avant => avant.size ? new Set() : avant)
    terminerLaFile()
  }

  const hauteurDeLaChaine = (lettres: number) => ladderFor(Array.from({ length: Math.max(1, lettres) }, () => 'correct' as const))[Math.max(0, lettres - 1)] ?? 0

  /**
   * Ce qui reste à montrer d'un tour de chaîne : ce sont des lettres posées à l'instant.
   * `finDeFenetre` : l'heure où le tour suivant part, quand celui-ci vient de se fermer.
   */
  const montrerLaChaine = (duTour: Parameters<typeof nouveautesDeChaine>[1], owner: 'player' | 'bot', finDeFenetre: number | null = null) => {
    const neuf = nouveautesDeChaine(chaineVue.current, duTour)
    chaineVue.current = neuf.vu
    const etapes = etapesDeChaine(neuf)
    if (!etapes.length) return
    let lettres = neuf.rang
    const aMontrer = etapes.map(etape => {
      if (etape.kind === 'correct') lettres += 1
      return { etape, hauteur: hauteurDeLaChaine(lettres), lettres }
    })
    if (owner === 'bot' && (finDeFenetre === null || serverNow() < finDeFenetre + EMPTY_TURN_NOTICE_MS)) {
      const maintenant = Date.now()
      const depuis = neuf.rang === 0 || dernierLotDeLaChaine.current === null ? 2_000 : maintenant - dernierLotDeLaChaine.current
      dernierLotDeLaChaine.current = maintenant
      fileDeLaChaine.current.push(...aMontrer)
      pasDeLaFile.current = pasDeLaChaine(fileDeLaChaine.current.length, depuis)
      setLettresRetenues(avant => new Set([...avant, ...neuf.cases]))
      if (minuteurDeLaFile.current === null) montrerLaFile()
      return
    }
    // Mes lettres, déjà jugées ; ou un tour clos depuis trop longtemps pour être rejoué.
    if (minuteurDeLaFile.current !== null) viderLaFile()
    stopAnimationTimer()
    aMontrer.forEach(({ etape, hauteur }) => peindreEtape(etape, owner, hauteur))
    effacerLaChaineDansUnInstant()
  }

  /**
   * LA FIN D'UN TOUR DE CHAÎNE : pas de révélation, les lettres ont déjà été vues.
   * La lettre fausse reste lisible pendant le temps mort, puis le tour suivant part.
   */
  const finirLeTourDeChaine = (turn: MatchTurn, owner: 'player' | 'bot', finalScores: Record<string, number>, revealEndsAt: number | null) => {
    // Mon tour vient de se fermer : seule la lettre déjà partie attend encore sa réponse.
    // Un sondage peut aussi apprendre le tour d'avant, qui ne change rien à mes lettres.
    if (turn.playerId === playerId) lettresEnAttente.current = lettresEnAttente.current.slice(0, lettreEnRoute.current ? 1 : 0)
    peindreLesLettresEnAttente()
    // Un tour clos depuis longtemps (appli rouverte) n'a plus rien à montrer. Décidé à
    // son arrivée : le temps que passe la file ne doit pas faire disparaître la lettre fausse.
    const tropTard = revealEndsAt !== null && serverNow() > revealEndsAt + EMPTY_TURN_NOTICE_MS
    // Seulement un tour qu'on suivait : à l'ouverture de la partie, rien ne se rejoue.
    if (chaineVue.current?.tour === turn.turnNumber) montrerLaChaine(tourClos(turn), owner, revealEndsAt)
    // Ses dernières lettres d'abord : la lettre fausse et le temps mort viennent après.
    if (minuteurDeLaFile.current !== null) {
      if (revealEndsAt !== null) pasDeLaFile.current = pasAvantLeTourSuivant(pasDeLaFile.current, fileDeLaChaine.current.length, revealEndsAt - serverNow())
      resolvingRef.current = true; setResolving(true); setRevealingPlayerId(turn.playerId)
      apresLaFile.current = () => conclureLeTourDeChaine(turn, owner, finalScores, tropTard)
      return
    }
    conclureLeTourDeChaine(turn, owner, finalScores, tropTard)
  }

  const conclureLeTourDeChaine = (turn: MatchTurn, owner: 'player' | 'bot', finalScores: Record<string, number>, tropTard: boolean) => {
    setDisplayedScores(finalScores)
    resolvingRef.current = false; setResolving(false); setRevealingPlayerId(null)
    const apres = matchRef.current
    if (apres?.status === 'finished') {
      if (apres.finishReason !== 'completed') return
      // La dernière lettre reste un instant à l'écran, comme après un coup ordinaire.
      resolvingRef.current = true; setResolving(true); setStatus('Grille terminée')
      animationTimer.current = window.setTimeout(() => {
        setGreenCells(new Set()); setOrangeCells(new Set()); setWordHighlight(null)
        resolvingRef.current = false; setResolving(false); setStatus('Partie terminée')
        animationTimer.current = null
      }, FINAL_GRID_COMPLETION_HOLD_MS)
      return
    }
    if (tropTard) return
    const faux = turn.wrongPlacements[0]
    emptyTurnNoticeUntil.current = Date.now() + EMPTY_TURN_NOTICE_MS
    setStatus(statutDeFinDeTour(turn, owner === 'player', opponentNameRef.current))
    if (!faux) return
    if (owner === 'player') playEffect('error')
    stopAnimationTimer()
    setGreenCells(new Set()); setOrangeCells(new Set()); setWordHighlight(null)
    setWrongCells(new Set([faux.cellIndex]))
    setRevealedWrong({ [faux.cellIndex]: faux.letter })
    animationTimer.current = window.setTimeout(() => {
      setWrongCells(new Set()); setRevealedWrong({})
      animationTimer.current = null
    }, 1_400)
  }

  /** `frais` : le coup que je viens d'envoyer, qui se révèle toujours (turnChoreography.ts). */
  const animateTurn = (turn: MatchTurn, owner: 'player' | 'bot', finalScores: Record<string, number>, revealEndsAt: number | null, frais = false) => {
    if (matchRef.current?.chaine) { finirLeTourDeChaine(turn, owner, finalScores, revealEndsAt); return }
    stopAnimationTimer()
    setWrongCells(new Set())
    setRevealedWrong({})
    // La séquence et son minutage se décident dans `game/turnChoreography.ts`,
    // sans React ni minuteur — donc sous test. Ne reste ici que la peinture :
    // un `switch` qui traduit chaque étape décrite en effets d'écran.
    const steps = planTurnSteps(turn)
    const hauteurs = ladderFor(steps.map(step => step.kind))
    const peint = (step: TurnStep, hauteur: number) => peindreEtape(step, owner, hauteur)
    const restant = revealRemainingMs(steps.length, revealEndsAt, serverNow())
    const revealRemaining = frais ? fenetreDuCoupFrais(steps.length, restant) : restant
    const finishAnimation = () => {
      setGreenCells(new Set()); setOrangeCells(new Set()); setWrongCells(new Set()); setWordHighlight(null)
      setRevealedWrong({}); provisionalRef.current = {}; setProvisional({})
      setDisplayedScores(finalScores)
      resolvingRef.current = false; setResolving(false); setRevealingPlayerId(null)
      const latest = matchRef.current
      setStatus(latest?.status === 'finished' ? 'Partie terminée' : latest?.currentPlayerId === playerId ? 'À toi de jouer' : `Au tour de ${opponentNameRef.current}`)
      animationTimer.current = null
    }
    // If this result reached a phone late (background tab or weak network), do
    // not replay an old reveal over the already-running 45-second turn.
    if (revelationDepassee(steps.length, revealEndsAt, revealRemaining)) {
      finishAnimation()
      return
    }
    resolvingRef.current = steps.length > 0
    setResolving(steps.length > 0)
    setRevealingPlayerId(steps.length > 0 ? turn.playerId : null)
    setDisplayedScores(openingScores(finalScores, turn, steps.length))
    const stepDelay = turnStepDelayMs(steps.length, revealRemaining)
    const play = (index: number) => {
      const step = steps[index]
      if (!step) {
        if (matchRef.current?.status === 'finished' && steps.length) {
          setStatus('Grille terminée')
          animationTimer.current = window.setTimeout(finishAnimation, FINAL_GRID_COMPLETION_HOLD_MS)
        } else finishAnimation()
        return
      }
      peint(step, hauteurs[index] ?? 0)
      if (step.points) setDisplayedScores(current => ({ ...current, [turn.playerId]: (current[turn.playerId] ?? 0) + step.points }))
      animationTimer.current = window.setTimeout(() => play(index + 1), stepDelay)
    }
    if (steps.length) play(0)
    else {
      provisionalRef.current = {}; setProvisional({}); setDisplayedScores(finalScores)
      // Ce tour vide peut interrompre la révélation d'un coup précédent : sans
      // ceci, le nom de l'adversaire restait « en révélation » et sa carte
      // restait allumée pendant tout MON tour (vu le 15/10/2026, F1).
      resolvingRef.current = false; setResolving(false); setRevealingPlayerId(null)
      emptyTurnNoticeUntil.current = Date.now() + EMPTY_TURN_NOTICE_MS
      setStatus(turn.kind === 'timeout'
        ? owner === 'player' ? 'Tour terminé' : `${opponentNameRef.current} n’a pas joué`
        : owner === 'player' ? 'Tour passé' : `${opponentNameRef.current} passe`)
    }
  }

  /**
   * « Quête accomplie », sur MES coups, d'où qu'ils arrivent.
   *
   * Un coup que je viens de jouer revient par la réponse de `playMatchTurn`, pas
   * par le sondage : tant que le compte ne se faisait qu'à la réception d'un
   * instantané distant, le bandeau ne s'affichait jamais dans une partie
   * ordinaire. Le tableau des quêtes est relu à chaque coup — au montage il peut
   * encore être vide, et il change à minuit.
   */
  const annoncerQuetes = (tour: NonNullable<MatchState['lastTurn']>) => {
    // La partie guidée ne compte pour aucune quête : le serveur ne la connaît pas.
    if (guidee || tour.playerId !== playerId || questsComptes.current.has(tour.id)) return
    questsComptes.current.add(tour.id)
    const avant = questCounters.current
    const apres = addCounters(avant, countersFromTurn(tour))
    questCounters.current = apres
    const finies = questsJustCompleted(loadQuestBoard()?.day ?? [], avant, apres)
    if (finies.length) setQuestDone({ cle: Date.now(), titre: finies[0].title })
  }

  const acceptRemoteSnapshot = (next: MatchState) => {
    if (!alive.current) return
    if (partirSiRemplacee(next)) return
    // A new grid must arrive with its geometry. If the authoritative snapshot is
    // missing it, do NOT record this version — otherwise the next poll reports
    // "already known", the grid never reloads, and the loading screen freezes.
    const needsGrid = loadedGridId.current !== next.gridId
    if (needsGrid && !next.grid) throw new Error('Le serveur n’a pas transmis la grille publique de cette partie.')
    synchro.marquerAJour()
    const dejaOuverte = Boolean(matchRef.current)
    applyMatchState(next)
    const imagesRendues = Boolean(next.grid && next.cleDeGrille && next.cleDeGrille !== cleDeGrilleChargee.current)
    if (next.grid && (needsGrid || imagesRendues)) {
      // Online matches receive a sanitized board from the authoritative server:
      // clues and word geometry are present, answers and cell solutions are not.
      loadedGridId.current = next.gridId
      cleDeGrilleChargee.current = next.cleDeGrille ?? null
      setGrid(next.grid)
    }
    setError(null)
    // Les lettres de la chaîne, d'où qu'elles viennent. À l'ouverture, ce qui est déjà
    // sur le plateau n'a pas à se rejouer. Le tour de l'autre arrive aussi par ici.
    if (next.chaine?.lettres.length && next.chaine.tour === next.turnNumber) {
      if (dejaOuverte) montrerLaChaine(tourEnCours(next.chaine), next.currentPlayerId === playerId ? 'player' : 'bot')
      else chaineVue.current = nouveautesDeChaine(null, tourEnCours(next.chaine)).vu
    }
    if (next.lastTurn && next.lastTurn.id !== seenTurn.current) {
      seenTurn.current = next.lastTurn.id
      annoncerQuetes(next.lastTurn)
      // Mon coup peut revenir par la mise à jour reçue AVANT la réponse de
      // l'envoi (temps réel) : il est tout aussi frais, s'il date de moins de 15 s.
      const envoi = derniereValidation.current
      const frais = next.lastTurn.playerId === playerId && envoi !== null && envoi.tour === next.lastTurn.turnNumber && performance.now() - envoi.a < 15_000
      animateTurn(next.lastTurn, next.lastTurn.playerId === playerId ? 'player' : 'bot', next.scores, next.status === 'active' ? new Date(next.turnStartedAt).getTime() : null, frais)
    } else if (!resolvingRef.current && minuteurDeLaFile.current === null) {
      setDisplayedScores(current => sameNumberRecord(current, next.scores) ? current : next.scores)
    }
  }

  const recoverConcurrentUpdate = (reason: unknown, gardees: Record<number, Tile> = {}) => {
    const latest = matchStateFromConflict<MatchState>(reason)
    if (!latest) return false
    provisionalRef.current = gardees
    setProvisional(gardees)
    setSelected(null)
    acceptRemoteSnapshot(latest)
    pollingRef.current?.wake()
    return true
  }

  // L'écran vit tant que la partie : ses minuteurs d'animation meurent avec lui.
  // Déclaré AVANT la synchro, pour que `alive` soit vrai à son premier sondage.
  useEffect(() => {
    alive.current = true
    window.scrollTo(0, 0)
    return () => {
      alive.current = false
      stopAnimationTimer()
      if (hintFlightTimer.current !== null) window.clearTimeout(hintFlightTimer.current)
      if (hintLandingTimer.current !== null) window.clearTimeout(hintLandingTimer.current)
      if (turnAlertTimer.current !== null) window.clearTimeout(turnAlertTimer.current)
      if (rerollTimer.current !== null) window.clearTimeout(rerollTimer.current)
      if (rackBonusTimer.current !== null) window.clearTimeout(rackBonusTimer.current)
      if (minuteurDeLaFile.current !== null) window.clearTimeout(minuteurDeLaFile.current)
    }
    // The match identity is fixed for the lifetime of this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId, playerId])

  // La synchro avec le serveur : sondage adaptatif réveillé par le temps réel
  // (game/useSynchroDePartie.ts, sortie d'ici le 22/10/2026, K3). Une partie
  // morte sans rien à l'écran ramène à l'accueil, ce qui nettoie l'adresse.
  const synchro = useSynchroDePartie({
    matchId, playerId, partieRef: matchRef, setError,
    appliquer: acceptRemoteSnapshot,
    recupererConflit: reason => recoverConcurrentUpdate(reason),
    partieDisparue: () => { if (alive.current) onHome() },
    recevoirEnDirect: recu => setEnDirect(actuel => enDirectLePlusRecent(actuel, recu)),
    recevoirChaine: recu => recevoirLaChaine(recu),
    // Le canal renvoie aussi les siennes : elles sont déjà à l'écran.
    recevoirEmote: recu => { if (recu.playerId !== playerId) emotes.recevoir(recu.emote) },
  })
  // Les lettres de l'autre pendant son tour (game/lettresEnDirect.ts).
  const lettresEnDirect = useLettresUneAUne(enDirect, useMemo(() => lettresDeLAdversaire(enDirect, match, playerId), [enDirect, match, playerId]))
  const plateauAffiche = useMemo(() => {
    const plateau = match?.board ?? {}
    return lettresRetenues.size ? Object.fromEntries(Object.entries(plateau).filter(([cellIndex]) => !lettresRetenues.has(Number(cellIndex)))) : plateau
  }, [match?.board, lettresRetenues])
  const pollingRef = synchro.pollingRef
  // Le guide de la partie guidée : les lettres posées (case → lettre), un réveil du
  // sondage quand le moteur a changé, et la sortie « Passer le tutoriel ».
  const lettresPosees = useMemo(() => Object.fromEntries(Object.entries(provisional).map(([index, tuile]) => [index, tuile.letter])) as Record<number, string>, [provisional])
  const reveillerLaPartie = useCallback(() => pollingRef.current?.wake(), [pollingRef])
  const passerLeGuide = () => {
    const premiere = premierLancement()
    if (premiere) noterPremierPas('essai_passe')
    terminerLeTutoriel(premiere)
    onHome()
  }

  // La récompense XP / plumes est écrite par le serveur avec le dernier coup :
  // on la demande DÈS la fin, elle se charge pendant l'animation au lieu
  // d'attendre l'écran de fin (matchRewardPrefetch.ts, 18/09/2026).
  const partieFinie = match?.status === 'finished' ? match.id : null
  useEffect(() => {
    if (partieFinie && !guidee) void prechargerRecompense(partieFinie).catch(() => undefined)
  }, [guidee, partieFinie])

  useEffect(() => { provisionalRef.current = provisional }, [provisional])
  useEffect(() => { resolvingRef.current = resolving }, [resolving])
  useEffect(() => { hintRequestingRef.current = hintRequesting }, [hintRequesting])
  useEffect(() => {
    const presence = startAdaptivePolling({
      task: () => setSocialPresence(playerId, 'playing').catch(() => undefined),
      delay: presenceHeartbeatDelay,
    })
    return () => {
      presence.stop()
      void setSocialPresence(playerId, 'online').catch(() => undefined)
    }
  }, [playerId])

  useEffect(() => {
    if (isMyTurn && !wasMyTurn.current) {
      setTurnAlert(true)
      haptic(20)
      playEffect('turn')
      document.title = 'À toi de jouer · MotMan'
      if (turnAlertTimer.current !== null) window.clearTimeout(turnAlertTimer.current)
      turnAlertTimer.current = window.setTimeout(() => { setTurnAlert(false); turnAlertTimer.current = null }, TURN_READY_DURATION_MS)
    } else if (!isMyTurn && match?.status === 'active') document.title = `Tour de ${opponentName} · MotMan`
    // La partie finie, l'onglet reprend son titre : il gardait « À vous de
    // jouer » jusque dans le menu.
    else if (match?.status === 'finished') document.title = initialTitle.current
    wasMyTurn.current = isMyTurn
  }, [isMyTurn, match?.status, opponentName])
  useEffect(() => () => { document.title = initialTitle.current }, [])

  useEffect(() => {
    // Une lettre encore en route passe d'abord : elle peut être la dernière du tour.
    if (assignedToMe && !match?.pause && turnHasStarted && turnPhase.expired && match && !lettreEnVol && !submittedTurns.current.has(match.turnNumber)) {
      submitTurnRef.current(true)
    }
  }, [assignedToMe, lettreEnVol, match, match?.pause, turnHasStarted, turnPhase.expired])

  // Le brouillon de lettres, parti au fil du tour (game/useBrouillonDuTour.ts). Pas
  // en chaîne : chaque lettre y est déjà jugée dès qu'elle est posée.
  useBrouillonDuTour({ playerId, partieRef: matchRef, provisional, peutJouer: canAct && !enChaine, enResolution: resolving, tour: match?.turnNumber })

  useEffect(() => {
    if (!match || resolving) return
    const next = match.status === 'finished' ? 'Partie terminée' : match.pause ? 'Partie en pause' : lectureRestante !== null && !isMyTurn ? 'Lecture de la grille' : isMyTurn ? 'À toi de jouer' : `Au tour de ${opponentName}`
    const remaining = emptyTurnNoticeUntil.current - Date.now()
    if (match.status === 'active' && !match.pause && remaining > 0) {
      const timer = window.setTimeout(() => setStatus(next), remaining)
      return () => window.clearTimeout(timer)
    }
    setStatus(next)
  }, [isMyTurn, match?.status, match?.turnNumber, match?.pause, opponentName, resolving])

  // L'attente court dès que le tour APPARTIENT au joueur, ce qui lui donne ses
  // deux origines sans que cet écran ait à les distinguer : le début du tour en
  // temps limité, l'arrivée sur la partie en temps illimité (game/idleAssist.ts).
  // Elle n'attend pas `canAct` : les 1,8 s du « À vous ! » ne sont pas une
  // action du joueur, elles font partie de son attente. Le voile empêche
  // seulement la mise en valeur de s'AFFICHER, c'est `idleAssistCue` qui s'en
  // charge à partir de `canAct`.
  useEffect(() => {
    setInactif(false)
    if (!isMyTurn || resolving) return
    const attente = window.setTimeout(() => setInactif(true), IDLE_ASSIST_DELAY_MS)
    return () => window.clearTimeout(attente)
  }, [activite, isMyTurn, match?.id, match?.turnNumber, resolving])

  /** Celui qui attend : la lettre arrive sans relire la partie (game/chaineDuTour.ts). */
  const recevoirLaChaine = (evenement: EvenementDeChaine) => {
    const partie = matchRef.current
    if (!alive.current || !partie?.chaine || partie.currentPlayerId === playerId) return
    const suite = appliquerEvenementDeChaine(partie, evenement)
    if (suite) acceptRemoteSnapshot(suite)
    else if (evenement.turnNumber > partie.turnNumber) pollingRef.current?.wake()
  }

  const peindreLesLettresEnAttente = () => {
    const posees: Record<number, Tile> = Object.fromEntries(lettresEnAttente.current.map(lettre => [lettre.cellIndex, lettre.tile]))
    provisionalRef.current = posees
    setProvisional(posees)
  }

  /**
   * ON ENCHAÎNE SANS ATTENDRE LE SERVEUR (03/11/2026, retour du propriétaire : « ça pause
   * tout sauf le temps »). La lettre est à l'écran au toucher, le joueur pose déjà la
   * suivante, et le serveur les juge derrière, une à la fois et dans l'ordre : le numéro
   * de chacune dépend du verdict de la précédente. Sa vitesse n'est donc limitée que par
   * les lettres qui restent au chevalet.
   */
  const envoyerLettre = (tile: Tile, cellIndex: number) => {
    if (!matchRef.current?.chaine || provisionalRef.current[cellIndex] || lettresEnAttente.current.some(lettre => lettre.tile.id === tile.id)) return
    lettresEnAttente.current.push({ tile, cellIndex, partieA: serverNow() })
    peindreLesLettresEnAttente()
    setSelected(null); setError(null); haptic(10); playEffect('place'); noterActivite()
    if (!lettreEnRoute.current) envoyerLaSuivante()
  }

  const envoyerLaSuivante = () => {
    const partie = matchRef.current
    const lettre = lettresEnAttente.current[0]
    if (!partie?.chaine || !lettre) {
      lettreEnRoute.current = false
      setLettreEnVol(false)
      return
    }
    lettreEnRoute.current = true
    setLettreEnVol(true)
    const lenteur = window.setTimeout(() => setAvisDeLettre('lente'), 2_500)
    poserLettreDeChaine(playerId, partie.id, { turnNumber: partie.turnNumber, numero: numeroSuivant(partie), cellIndex: lettre.cellIndex, letter: lettre.tile.letter, partieA: lettre.partieA })
      .then(reponse => {
        if (!alive.current) return
        recevoirVerdict(reponse)
      })
      .catch(raison => {
        if (!alive.current) return
        // Rien de perdu : les lettres reviennent au chevalet, et la relecture dit où en est le serveur.
        lettresEnAttente.current = []
        peindreLesLettresEnAttente()
        if (recoverConcurrentUpdate(raison)) return
        const payload = (raison as { payload?: { match?: MatchState } })?.payload
        if (payload?.match) applyMatchState(payload.match)
        setError(raison instanceof Error ? raison.message : 'Ta lettre n’est pas arrivée. Réessaie.')
        pollingRef.current?.wake()
      })
      .finally(() => {
        window.clearTimeout(lenteur)
        setAvisDeLettre(null)
        if (alive.current) envoyerLaSuivante()
      })
  }

  const lettreFausseMinuteur = useRef<number | undefined>(undefined)
  const montrerLaLettreFausse = (cellIndex: number, letter: string) => {
    setWrongCells(new Set([cellIndex]))
    setRevealedWrong({ [cellIndex]: letter })
    playEffect('error')
    window.clearTimeout(lettreFausseMinuteur.current)
    lettreFausseMinuteur.current = window.setTimeout(() => {
      if (!alive.current) return
      setWrongCells(new Set())
      setRevealedWrong({})
    }, 900)
  }

  const recevoirVerdict = (reponse: ReponseDeLettre) => {
    const jugee = lettresEnAttente.current.shift()
    const juste = 'juste' in reponse.lettre && reponse.lettre.juste === true
    if (jugee && juste) chevaletDeChaine.current = placeLiberee(chevaletDeChaine.current, jugee.tile.id)
    // Fausse, refusée ou tour fermé : celles qui suivaient ne partiront pas, elles reviennent au chevalet.
    if (!juste || reponse.partie.currentPlayerId !== playerId) lettresEnAttente.current = []
    peindreLesLettresEnAttente()
    const partie = matchRef.current
    if (!partie) return
    // Au calme, une lettre fausse se montre un instant, puis revient au chevalet.
    if (partie.calme && jugee && reponse.lettre.statut === 'jouee' && !juste) montrerLaLettreFausse(jugee.cellIndex, jugee.tile.letter)
    // Une réponse dépassée par une lecture plus récente : celle-ci a déjà tout dit, et
    // rejouer son ancien `lastTurn` ferait repasser le tour d'avant à l'écran.
    if (Date.parse(reponse.partie.updatedAt) < Date.parse(partie.updatedAt)) return
    acceptRemoteSnapshot(fusionnerReponseDeLettre(partie, reponse, playerId))
    if (reponse.lettre.raison === 'trop-tard') setStatus('Tour terminé')
    // Refusée sans coûter le tour : le chevalet a changé, ou un autre écran a joué.
    else if (reponse.lettre.statut === 'refusee') pollingRef.current?.wake()
  }

  // LE PREMIER GESTE COUPE LA LECTURE (23/11/2026, match-api/lectureCoupee.ts). La
  // première lettre posée pendant les 30 s de lecture lance le tour, chrono plein, pour
  // les deux écrans. En chaîne, la lettre part elle-même au serveur et coupe la lecture ;
  // un indice, un mélange ou une validation la coupent aussi, côté serveur.
  const lectureCoupee = useRef<string | null>(null)
  const couperLaLecture = () => {
    const partie = matchRef.current
    if (!partie || partie.chaine || lectureCoupee.current === partie.id) return
    if (!jouableEnLecture(partie) || serverNow() >= new Date(partie.turnStartedAt).getTime()) return
    lectureCoupee.current = partie.id
    // Sans réponse, la lecture court jusqu'au bout et le tour part après : rien n'est perdu.
    commencerLeTour(playerId, partie.id).then(suite => { if (alive.current) applyMatchState(suite) }).catch(() => undefined)
  }

  const placeTile = (tile: Tile, cellIndex: number, origin: 'rack' | number = 'rack') => {
    if (!canAct || resolving || !grid || match?.board[cellIndex] || grid.cells[cellIndex].kind !== 'letter') return
    if (match?.chaine) { envoyerLettre(tile, cellIndex); return }
    couperLaLecture()
    updateProvisional(current => {
      const next = { ...current }
      Object.entries(next).forEach(([index, item]) => { if (item.id === tile.id) delete next[Number(index)] })
      const displaced = next[cellIndex]
      next[cellIndex] = tile
      if (displaced && typeof origin === 'number' && origin !== cellIndex) next[origin] = displaced
      return next
    })
    setSelected(null); setStatus('À valider'); haptic(10); playEffect('place'); noterActivite()
  }

  const returnTile = (cellIndex: number) => {
    updateProvisional(current => { const next = { ...current }; delete next[cellIndex]; return next })
    setStatus('Lettre reprise'); haptic(6); playEffect('pick'); noterActivite()
  }

  // ── LES LETTRES VOLENT (15/10/2026, « MotMan au toucher », H1) ──────────
  // Posée au toucher, une lettre vole de sa place au chevalet jusqu'à sa case ;
  // reprise, elle y revient. L'état du jeu change aussitôt, comme avant : le vol
  // n'est qu'une image qui part de l'ancienne place (FLIP), 210 ms au plus.
  const volEnAttente = useRef<{ vers: 'case' | 'chevalet'; cellIndex: number; tileId: string; depuis: DOMRect; instant: number } | null>(null)
  const lettreDeLaCase = (cellIndex: number) => document.querySelector<HTMLElement>(`.confirmed-board-layer > :nth-child(${cellIndex + 1})`)
  const lettreDuChevalet = (tileId: string) => document.querySelector<HTMLElement>(`[data-rack-id="${CSS.escape(tileId)}"]`)
  const poserAuToucher = (tile: Tile, cellIndex: number) => {
    const depuis = lettreDuChevalet(tile.id)?.getBoundingClientRect()
    if (depuis) volEnAttente.current = { vers: 'case', cellIndex, tileId: tile.id, depuis, instant: performance.now() }
    placeTile(tile, cellIndex)
  }
  const reprendreAuToucher = (cellIndex: number, tile: Tile) => {
    // En chaîne, une lettre posée est partie : elle ne se reprend pas.
    if (matchRef.current?.chaine) return
    const depuis = lettreDeLaCase(cellIndex)?.getBoundingClientRect()
    if (depuis) volEnAttente.current = { vers: 'chevalet', cellIndex, tileId: tile.id, depuis, instant: performance.now() }
    returnTile(cellIndex)
  }
  useLayoutEffect(() => {
    const vol = volEnAttente.current
    volEnAttente.current = null
    if (!vol || performance.now() - vol.instant > 300 || motionReduced()) return
    const cible = vol.vers === 'case' ? lettreDeLaCase(vol.cellIndex) : lettreDuChevalet(vol.tileId)
    const arrivee = cible?.getBoundingClientRect()
    if (!cible || !arrivee?.width) return
    const dx = vol.depuis.left + vol.depuis.width / 2 - (arrivee.left + arrivee.width / 2)
    const dy = vol.depuis.top + vol.depuis.height / 2 - (arrivee.top + arrivee.height / 2)
    cible.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${vol.depuis.width / arrivee.width})` }, { transform: 'none' }], { duration: 210, easing: 'cubic-bezier(.2,.8,.3,1)' })
  }, [provisional])

  // ── UNE NOUVELLE MAIN (H3) : les lettres d'un nouveau tour se posent une à
  // une. Pas pour la relance, qui a déjà sa distribution, ni pour une seule
  // lettre qui change.
  const mainPrecedente = useRef<Set<string> | null>(null)
  useLayoutEffect(() => {
    const ids = rack.map(tile => tile.id)
    const avant = mainPrecedente.current
    mainPrecedente.current = new Set(ids)
    if (!avant || rackRolling || motionReduced()) return
    const nouvelles = ids.filter(id => !avant.has(id))
    // En chaîne, la lettre donnée se pose à sa place d'un seul petit mouvement.
    if (enChaine && nouvelles.length === 1) {
      lettreDuChevalet(nouvelles[0])?.animate([{ opacity: 0, transform: 'translateY(-8px) scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'ease-out' })
      return
    }
    if (nouvelles.length < 2) return
    nouvelles.forEach((id, rang) => lettreDuChevalet(id)?.animate(
      [{ opacity: 0, transform: 'translateY(-14px) scale(.86)' }, { opacity: 1, transform: 'none' }],
      { duration: 300, delay: rang * 45, easing: 'cubic-bezier(.34,1.3,.55,1)', fill: 'backwards' },
    ))
  }, [rack]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── LA VISÉE ────────────────────────────────────────────────────────────
  // Le calcul lui-même vit dans `game/dropTargeting.ts`, sous test. Ici il ne
  // reste que le relevé des cases et le branchement des événements.
  //
  // Les positions sont relevées au DÉBUT du geste, pas à chaque déplacement :
  // mesurer cinquante-six cases à chaque `pointermove` coûterait un
  // recalcul de mise en page par image sur un téléphone modeste, et c'est
  // exactement la saccade qu'on cherche à éviter. Le relevé est refait si la
  // page défile, seul cas où il devient faux en cours de geste.
  const cellBoxesRef = useRef<CellBox[]>([])
  const refreshCellBoxes = () => { cellBoxesRef.current = measureCells() }

  const targetAt = (event: React.PointerEvent) => {
    const point = aimPoint(event.clientX, event.clientY, event.pointerType)
    const cell = cellAtPoint(cellBoxesRef.current, point.x, point.y)
    if (cell !== null) return cell
    // Le chevalet ne bénéficie pas de la tolérance : il est large, on ne le
    // manque pas, et un rattrapage y renverrait des lettres par erreur.
    const sous = document.elementFromPoint(point.x, point.y)
    return sous?.closest<HTMLElement>('[data-rack]') ? -1 : null
  }

  const pointerDown = (event: React.PointerEvent, tile: Tile, origin: 'rack' | number) => {
    // Un seul doigt à la fois : un deuxième contact (l'autre main, la paume, le
    // pouce qui tient le téléphone) ne reprend pas une lettre en plein geste.
    if (!canAct || resolving || drag) return
    if (enChaine && origin !== 'rack') return
    event.currentTarget.setPointerCapture(event.pointerId)
    refreshCellBoxes()
    // Le fantôme ne naît qu'au premier VRAI mouvement (22/10/2026) : un simple
    // toucher le faisait apparaître un instant et masquait la tuile.
    const depart = aimPoint(event.clientX, event.clientY, event.pointerType)
    setDrag({ tile, origin, pointerId: event.pointerId, x: depart.x, y: depart.y, x0: event.clientX, y0: event.clientY, glisse: false })
    // Un retour dès la PRISE, pas seulement à la pose : le doigt sait que la
    // lettre est attrapée avant même d'avoir bougé.
    haptic(8); playEffect('pick'); noterActivite()
  }
  const pointerMove = (event: React.PointerEvent) => {
    // Les autres contacts passent aussi par ici : sans ce filtre, le fantôme
    // sautait vers l'autre doigt, puis revenait au premier.
    if (!drag || event.pointerId !== drag.pointerId) return
    // Le fantôme suit LE POINT VISÉ, pas le doigt : ce qu'on voit est ce qui
    // sera posé. Le dessiner sous la main reviendrait à poser à l'aveugle.
    const point = aimPoint(event.clientX, event.clientY, event.pointerType)
    if (!drag.glisse) {
      // Encore un toucher : le doigt n'a pas assez bougé (dropTargeting.ts).
      if (Math.hypot(event.clientX - drag.x0, event.clientY - drag.y0) < SEUIL_GLISSER_PX) return
      setDrag(current => current && current.pointerId === event.pointerId ? { ...current, glisse: true, x: point.x, y: point.y } : current)
    }
    moveGhost(point.x, point.y)
    const nextTarget = targetAt(event)
    setDropTarget(current => current === nextTarget ? current : nextTarget)
  }
  const pointerUp = (event: React.PointerEvent) => {
    if (drag && event.pointerId !== drag.pointerId) return
    // Un TOUCHER ne pose ni ne retire rien ici : le clic qui suit reprend la
    // lettre posée, ou choisit celle du chevalet (22/10/2026, code U3).
    if (drag?.glisse) {
      const cible = targetAt(event)
      if (cible !== null && cible >= 0) placeTile(drag.tile, cible, drag.origin)
      else if (cible === -1 && typeof drag.origin === 'number') returnTile(drag.origin)
    }
    stopGhost(); setDrag(null); setDropTarget(null)
  }
  const pointerCancel = (event: React.PointerEvent) => {
    if (drag && event.pointerId !== drag.pointerId) return
    stopGhost(); setDrag(null); setDropTarget(null)
  }

  // Un défilement en cours de geste déplace les cases sous le doigt : sans ce
  // rafraîchissement, la visée continuerait de croire à l'ancienne position.
  useEffect(() => {
    if (!drag) return
    const relever = () => { cellBoxesRef.current = measureCells() }
    window.addEventListener('scroll', relever, { passive: true, capture: true })
    window.addEventListener('resize', relever, { passive: true })
    // Filet : si le doigt se lève hors de nos éléments (tour terminé en plein
    // geste, lettre désactivée), le geste se termine quand même. Sans lui, la
    // règle « un seul doigt à la fois » bloquerait toute prise suivante.
    const fin = (event: PointerEvent) => {
      if (event.pointerId !== drag.pointerId) return
      stopGhost(); setDrag(null); setDropTarget(null)
    }
    window.addEventListener('pointerup', fin)
    window.addEventListener('pointercancel', fin)
    return () => {
      window.removeEventListener('scroll', relever, { capture: true } as EventListenerOptions)
      window.removeEventListener('resize', relever)
      window.removeEventListener('pointerup', fin)
      window.removeEventListener('pointercancel', fin)
    }
  }, [drag, stopGhost])

  const validate = async (automatic = false) => {
    const currentMatch = matchRef.current
    if (!currentMatch || currentMatch.status !== 'active' || currentMatch.currentPlayerId !== playerId || resolvingRef.current || lettreEnRoute.current) return
    if (!automatic && (!canAct || serverNow() >= new Date(currentMatch.turnEndsAt).getTime())) return
    if (submittedTurns.current.has(currentMatch.turnNumber)) return
    submittedTurns.current.add(currentMatch.turnNumber)
    derniereValidation.current = { tour: currentMatch.turnNumber, a: performance.now() }
    resolvingRef.current = true; setResolving(true); setError(null); setStatus(automatic ? 'Tour terminé · validation…' : 'Validation…')
    // L'écran ne reste jamais muet (25/10/2026) : « Validation… » pendant 20 s,
    // puis le tour suivant, c'est ce que le propriétaire a vécu par réseau lent.
    const lenteur = window.setTimeout(() => setStatus('Connexion lente · ton coup arrive…'), 3_000)
    try {
      // En chaîne, tout est déjà jugé : « Passer » et 00:00 ne font que fermer le tour.
      const response = await playMatchTurn(playerId, currentMatch.id, currentMatch.turnNumber, currentMatch.chaine ? [] : Object.entries(provisionalRef.current).map(([cellIndex, tile]) => ({ cellIndex: Number(cellIndex), letter: tile.letter })), automatic, currentMatch.chaine ? undefined : currentMatch.updatedAt)
      window.clearTimeout(lenteur)
      applyMatchState(response.match)
      annoncerQuetes(response.result)
      // Le silence peut clore la partie sans tour neuf à montrer (« Je suis là », matchTurns.ts) :
      // l'écran de fin ne doit pas attendre une révélation qui n'existe pas.
      if (response.match.chaine) { resolvingRef.current = false; setResolving(false) }
      if (seenTurn.current !== response.result.id) {
        seenTurn.current = response.result.id
        animateTurn(response.result, 'player', response.match.scores, response.match.status === 'active' ? new Date(response.match.turnStartedAt).getTime() : null, true)
      }
    } catch (reason) {
      window.clearTimeout(lenteur)
      // La partie a bougé depuis le dernier sondage. Avant le 16/10/2026, le
      // plateau se vidait et rien ne repartait : à 00:00, le joueur perdait ses
      // lettres. Tant que le tour est encore le sien, il les garde et l'envoi
      // repart aussitôt — une fois par tour, pour ne jamais boucler.
      const latest = matchStateFromConflict<MatchState>(reason)
      const gardees = latest ? lettresGardeesApresConflit(provisionalRef.current, latest, playerId, currentMatch.turnNumber) : {}
      const recovered = recoverConcurrentUpdate(reason, gardees)
      const payload = (reason as { payload?: { match?: MatchState } })?.payload
      if (!recovered && payload?.match) applyMatchState(payload.match)
      // A lost response must not permanently lock the local turn. Retrying is
      // safe because the server returns the already-recorded result by turn id.
      submittedTurns.current.delete(currentMatch.turnNumber)
      resolvingRef.current = false; setResolving(false)
      if (!recovered) setError(reason instanceof Error ? reason.message : 'Validation impossible')
      const ceTour = `${currentMatch.id}:${currentMatch.turnNumber}`
      if (recovered && Object.keys(gardees).length && relanceApresConflit.current !== ceTour) {
        relanceApresConflit.current = ceTour
        window.setTimeout(() => submitTurnRef.current(automatic), 0)
      }
    }
  }
  submitTurnRef.current = automatic => { void validate(Boolean(automatic)) }

  const requestHint = async () => {
    if (!match || !canAct || resolving || hintRequestingRef.current) return
    noterActivite()
    const sourceRects = new Map<string, DOMRect>()
    rack.forEach(tile => {
      const provisionalOrigin = Object.entries(provisionalRef.current).find(([, placed]) => placed.letter === tile.letter)?.[0]
      const source = provisionalOrigin
        ? document.querySelector<HTMLElement>(`[data-cell="${provisionalOrigin}"] .letter-only`)
        : document.querySelector<HTMLElement>(`[data-rack-letter="${tile.letter}"]`)
      const rect = source?.getBoundingClientRect()
      if (rect) sourceRects.set(tile.letter, rect)
    })
    hintRequestingRef.current = true
    setHintRequesting(true)
    try {
      const pendingPlacements = Object.entries(provisionalRef.current)
        .map(([cellIndex, tile]) => ({ cellIndex: Number(cellIndex), letter: tile.letter }))
      const next = await requestMatchHint(playerId, match.id, pendingPlacements, match.updatedAt)
      const placedHint = next.hint
      if (placedHint) {
        const target = document.querySelector<HTMLElement>(`[data-cell="${placedHint.cellIndex}"]`)
        const sourceRect = sourceRects.get(placedHint.letter)
        const targetRect = target?.getBoundingClientRect()
        applyMatchState(next)
        updateProvisional(current => reconcileRackPlacements(
          Object.fromEntries(Object.entries(current).filter(([cellIndex]) => Number(cellIndex) !== placedHint.cellIndex)),
          next.racks[playerId] ?? [],
          next.turnNumber,
        ))
        setSelected(null)
        if (sourceRect && targetRect) {
          const fromX = sourceRect.left + sourceRect.width / 2
          const fromY = sourceRect.top + sourceRect.height / 2
          const toX = targetRect.left + targetRect.width / 2
          const toY = targetRect.top + targetRect.height / 2
          setHintFlight({ letter: placedHint.letter, cellIndex: placedHint.cellIndex, fromX, fromY, deltaX: toX - fromX, deltaY: toY - fromY })
          setStatus('Indice en route…')
        } else setAutoHintCell(placedHint.cellIndex)
        hintRequestingRef.current = false
        setHintRequesting(false)
        if (hintFlightTimer.current !== null) window.clearTimeout(hintFlightTimer.current)
        if (hintLandingTimer.current !== null) window.clearTimeout(hintLandingTimer.current)
        hintFlightTimer.current = window.setTimeout(() => {
          setHintFlight(null)
          setAutoHintCell(placedHint.cellIndex)
          // Seul au calme, il n'y a pas de points à compter : la lettre se pose, c'est tout.
          if (!matchRef.current?.calme) {
            showEffect({ kind: 'letter', label: '+0', owner: 'player', cellIndex: placedHint.cellIndex })
            setStatus('Indice placé · +0')
          }
          haptic([15, 35, 15])
          playEffect('place')
          hintFlightTimer.current = null
          hintLandingTimer.current = window.setTimeout(() => {
            setAutoHintCell(current => current === placedHint.cellIndex ? null : current)
            hintLandingTimer.current = null
          }, 1050)
        }, sourceRect && targetRect ? 720 : 40)
      } else { applyMatchState(next); hintRequestingRef.current = false; setHintRequesting(false) }
    }
    catch (reason) {
      hintRequestingRef.current = false
      setHintRequesting(false)
      if (!recoverConcurrentUpdate(reason)) setError(reason instanceof Error ? reason.message : 'Indice indisponible')
    }
  }

  const rerollRack = async () => {
    const currentMatch = matchRef.current
    if (!currentMatch || !canAct || resolving || rerollRequesting) return
    const rerollAllowed = canUseReroll({
      alreadyUsed: Boolean(currentMatch.rerollUsed?.[playerId]),
      pendingPlacements: Object.keys(provisionalRef.current).length,
      hintActive: currentMatch.hint?.playerId === playerId && currentMatch.hint.turnNumber === currentMatch.turnNumber,
    })
    if (!rerollAllowed) return
    noterActivite()
    setRerollRequesting(true)
    setError(null)
    try {
      const next = await rerollMatchRack(playerId, currentMatch.id, currentMatch.updatedAt)
      applyMatchState(next)
      setSelected(null)
      setRackRolling(true)
      setStatus('Nouvelles lettres')
      haptic([12, 24, 12])
      playEffect('reroll')
      if (rerollTimer.current !== null) window.clearTimeout(rerollTimer.current)
      rerollTimer.current = window.setTimeout(() => { setRackRolling(false); rerollTimer.current = null }, 620)
    } catch (reason) {
      if (!recoverConcurrentUpdate(reason)) setError(reason instanceof Error ? reason.message : 'Relance indisponible')
    } finally { setRerollRequesting(false) }
  }

  const leave = async () => {
    if (match?.status === 'active') {
      try { applyMatchState(await forfeitMatch(playerId, match.id, match.updatedAt)) } catch { /* Le serveur appliquera aussi le délai si la connexion est perdue. */ }
      // Défi du jour : fermé jusqu'à minuit et compté pour la série. On sort sans
      // écran de fin, c'est donc ici qu'on l'enregistre.
      recordDailyAbandon(match)
    }
    onExit()
  }

  // Le réveil du menu pendant une partie : un joueur cherche une partie classée.
  // On ne déclenche rien pendant une partie CLASSÉE (on y est déjà) ni pendant
  // le DÉFI DU JOUR — le serveur ne réveille d'ailleurs pas ces joueurs-là, ceci
  // est la ceinture côté écran.
  const partieClassee = match?.mode === 'ranked'
  const partieDuJour = Boolean(match?.isDaily)
  // « Rejouer » d'une partie MotMan+ : le même thème, au même rythme, tout de suite.
  const rejouerPlus = () => {
    void lancerPartiePlus(playerId, { theme: match?.themeChoisi ?? null, calme: Boolean(match?.calme) })
      .then(nouvelle => onOuvrirPartie?.(nouvelle.id), () => onExit())
  }
  useEffect(() => {
    if (!match || match.status !== 'active' || partieClassee || partieDuJour) return
    // La fenêtre SUIT l'état de la file : elle s'ouvre quand quelqu'un cherche
    // et se referme toute seule quand il annule (défaut relevé par le
    // propriétaire le 20/09/2026 — le message restait à promettre un adversaire
    // qui n'attendait plus). Le serveur réveille les menus à l'ouverture ET à
    // la fermeture ; le filet de dix secondes couvre le réveil perdu.
    let vivant = true
    const relire = () => {
      void loadMatchLobby(playerId)
        .then(lobby => {
          if (!vivant) return
          const cherche = (lobby.rankedSeekers ?? 0) > 0
          if (!cherche) classeRefuse.current = false
          setClasseCherche(cherche && !classeRefuse.current)
        })
        .catch(() => undefined)
    }
    const arreter = subscribeToMenuUpdates(playerId, scope => {
      if (scope === 'lobby' || scope === 'all') relire()
    })
    const filet = window.setInterval(() => { if (classeCherche) relire() }, 10_000)
    return () => { vivant = false; window.clearInterval(filet); arreter() }
  }, [classeCherche, match, match?.status, partieClassee, partieDuJour, playerId])

  // ── LES INVITATIONS SUR L'ÉCRAN DE FIN DE PARTIE (26/09/2026) ─────────────────
  // Le panneau d'invitation vivait dans le MENU, et le menu n'est pas monté
  // pendant une partie ni sur son écran de résultat. Le réveil temps réel y
  // était bien écouté — pour compter les joueurs du classé, rien d'autre.
  // Résultat mesuré : une revanche envoyée 49 s après la fin restait
  // invisible jusqu'à ce que le propriétaire se déconnecte et se reconnecte.
  //
  // Seulement une fois la partie TERMINÉE : pendant une partie en temps
  // limité, on ne peut de toute façon pas en rejoindre une autre.
  const [invitationRecue, setInvitationRecue] = useState<MatchInvitation | null>(null)
  const [reponseInvitation, setReponseInvitation] = useState(false)
  const [erreurInvitation, setErreurInvitation] = useState<string | null>(null)
  // Une invitation refusée ou déjà traitée ne doit pas revenir au sondage
  // suivant, parti avant que le serveur ait enregistré la réponse.
  const invitationsEcartees = useRef(new Set<string>())
  const partieTerminee = match?.status === 'finished'
  // La revanche que J'AI proposée. Le sondage ci-dessous la relit par ce `ref` :
  // son intervalle est créé une fois, il ne voit pas les états suivants.
  const [revanche, setRevancheEtat] = useState<EtatRevanche>({ etape: 'libre' })
  const [erreurRevanche, setErreurRevanche] = useState<string | null>(null)
  const revancheRef = useRef<EtatRevanche>({ etape: 'libre' })
  const setRevanche = (etat: EtatRevanche) => { revancheRef.current = etat; setRevancheEtat(etat) }
  const adversaireId = match?.playerIds.find(id => id !== playerId) ?? ''
  // Une partie NÉE D'UNE INVITATION est une partie entre amis : ni bot, ni
  // appariement, ni classé, ni défi du jour n'en portent.
  const revancheProposable = Boolean(partieTerminee && match?.invitationId && !match.bot && adversaireId)
  const entrerDansLaRevanche = (nouvelleId: string) => {
    // Comme « Retour à l'accueil », la partie terminée est validée — sinon son
    // résultat ressurgirait plus tard dans le menu. Sans l'attendre : la
    // fenêtre de lecture de la revanche court déjà.
    void acknowledgeMatchResult(playerId, { matchId }).catch(() => undefined)
    onOuvrirPartie?.(nouvelleId)
  }
  useEffect(() => {
    if (!partieTerminee) {
      setInvitationRecue(null)
      return
    }
    // Le panneau est celui du menu : ses styles ne sont chargés qu'avec lui.
    // Une partie ouverte depuis une notification démarre sans le menu.
    void import('./menu.css')
    const finiA = Date.now()
    let vivant = true
    const sondage = startAdaptivePolling({
      task: async () => {
        try {
          const lobby = await loadMatchLobby(playerId)
          if (!vivant) return
          setInvitationRecue(lobby.incoming.find(invitation => !invitationsEcartees.current.has(invitation.id)) ?? null)
          const attente = revancheRef.current
          if (attente.etape === 'attente') {
            const nouvelle = lobby.active.find(partie => partie.invitationId === attente.invitationId)
            if (nouvelle) entrerDansLaRevanche(nouvelle.id)
            // Ni partie, ni invitation encore en attente : refusée ou expirée.
            else if (!lobby.outgoing.some(invitation => invitation.id === attente.invitationId)) setRevanche({ etape: 'sans-reponse' })
          }
        } catch {
          // Un sondage manqué : le suivant repasse dans 5 s.
        }
      },
      delay: visibility => resultInvitationPollDelay(visibility, Date.now() - finiA),
    })
    // Le canal temps réel de l'application (App.tsx) reste ouvert pendant le
    // jeu : un réveil « lobby » fait lire tout de suite, sans attendre les 5 s.
    const reveil = (event: Event) => {
      const scope = (event as CustomEvent<{ scope?: string }>).detail?.scope ?? 'all'
      if (scope === 'lobby' || scope === 'all') sondage.wake()
    }
    window.addEventListener('motman:menu-wakeup', reveil)
    return () => {
      vivant = false
      sondage.stop()
      window.removeEventListener('motman:menu-wakeup', reveil)
    }
  // `entrerDansLaRevanche` ne dépend que de props stables pour cette partie.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partieTerminee, playerId])

  const proposerRevanche = async () => {
    if (!match || !adversaireId) return
    setErreurRevanche(null)
    setRevanche({ etape: 'envoi' })
    try {
      const lobby = await createInstantMatch(playerId, adversaireId, rythmeDeLaPartie(match))
      // Mon ami m'avait déjà réinvité au même rythme : le serveur a accepté SON
      // invitation au lieu d'en créer une seconde. La partie existe, on y entre.
      const dejaCommencee = lobby.active.find(partie => partie.id !== match.id && partie.playerIds.includes(adversaireId))
      if (dejaCommencee) {
        entrerDansLaRevanche(dejaCommencee.id)
        return
      }
      const envoyee = lobby.outgoing.find(invitation => invitation.guestId === adversaireId && invitation.pace === match.pace)
      setRevanche(envoyee ? { etape: 'attente', invitationId: envoyee.id } : { etape: 'libre' })
    } catch (raison) {
      setRevanche({ etape: 'libre' })
      setErreurRevanche(raison instanceof Error ? raison.message : 'L’invitation n’a pas pu partir.')
    }
  }

  const annulerRevanche = async () => {
    const attente = revancheRef.current
    if (attente.etape !== 'attente') return
    setRevanche({ etape: 'libre' })
    try {
      await cancelMatchInvitation(playerId, attente.invitationId)
    } catch {
      // Déjà acceptée ou expirée : le sondage suivant dira laquelle.
    }
  }

  const repondreInvitation = async (invitation: MatchInvitation, decision: 'accept' | 'decline') => {
    if (!match) return
    setReponseInvitation(true)
    setErreurInvitation(null)
    try {
      const lobby = await respondToMatchInvitation(playerId, invitation.id, decision)
      invitationsEcartees.current.add(invitation.id)
      setInvitationRecue(null)
      void clearDeliveredPushNotifications()
      if (decision !== 'accept') return
      const nouvelle = lobby.active.find(candidate => candidate.invitationId === invitation.id)
      if (!nouvelle) return
      // Comme « Retour à l'accueil », la partie terminée est validée — sinon son
      // résultat ressurgirait plus tard dans le menu. Sans l'attendre : la
      // fenêtre de lecture de la revanche court déjà.
      void acknowledgeMatchResult(playerId, { matchId: match.id }).catch(() => undefined)
      onOuvrirPartie?.(nouvelle.id)
    } catch (raison) {
      invitationsEcartees.current.add(invitation.id)
      setInvitationRecue(null)
      setErreurInvitation(raison instanceof Error ? raison.message : 'Cette invitation n’est plus disponible.')
    } finally {
      setReponseInvitation(false)
    }
  }

  // Un compteur redescendu (le joueur a rejoué) efface la confirmation d'avant.
  const missedByMe = match?.inactivity[playerId] ?? 0
  useEffect(() => { setStillThereAck(ack => acknowledgedAfter(ack, missedByMe)) }, [missedByMe])

  // UNE FENÊTRE S'OUVRE : la définition agrandie se referme (20/09/2026).
  // La loupe se pose au-dessus du plateau et y restait tant qu'on ne la fermait
  // pas ; « Tu es toujours là ? » s'ouvrait DERRIÈRE, décompte compris, et la
  // partie se perdait sans que rien ne se voie. Le tour manqué ne prévient pas :
  // c'est l'écran qui doit dégager la vue.
  const fenetreOuverte = Boolean(leaveOpen || optionsOpen || reportOpen || match?.pause) || missedByMe > 0
  useEffect(() => { if (fenetreOuverte) setExpandedClue(null) }, [fenetreOuverte])

  // Une sortie visible des qu'une erreur s'affiche : sans elle, l'ecran de
  // chargement est un cul-de-sac, et l'adresse `#partie=<id>` y ramene a chaque
  // actualisation.
  if (!match || !grid) return <main className="app-shell duel-loading"><Wifi /><h2>Connexion à la partie…</h2>{error ? <>
    <p>{error}</p>
    <button type="button" className="duel-loading-home" onClick={onHome}>Retour à l’accueil</button>
  </> : null}</main>

  const hint = match.hint?.playerId === playerId && match.hint.turnNumber === match.turnNumber ? match.hint : null
  // Trois indices par partie depuis le 23/09/2026 : le joueur doit voir
  // combien il lui en reste, sinon il ne sait pas qu'il peut en reprendre un.
  const indicesPris = match.hintUsed?.[playerId]
  const indicesQuiRestent = indicesRestants(indicesPris)
  const hintUsedInMatch = !canUseHint(indicesPris)
  const rerollUsedInMatch = Boolean(match.rerollUsed?.[playerId])
  const myScore = displayedScores[playerId] ?? match.scores[playerId] ?? 0
  const opponentScore = displayedScores[opponentId] ?? match.scores[opponentId] ?? 0
  const myInactivity = match.inactivity[playerId] ?? 0
  const hiddenStableLetterCell = hintFlight?.cellIndex ?? (hintRequesting && match.hint?.playerId === playerId ? match.hint.cellIndex : null)
  const idleCue = idleAssistCue({
    idle: inactif,
    canAct,
    resolving,
    turnUrgent: turnPhase.urgent,
    hint: { used: indicesPris, requesting: hintRequesting },
    reroll: {
      used: rerollUsedInMatch,
      requesting: rerollRequesting,
      pendingPlacements: Object.keys(provisional).length,
      hintActive: Boolean(hint),
    },
  })
  // En chaîne, il n'y a jamais rien à valider : chaque lettre part toute seule.
  const rienAValider = Boolean(match.chaine) || Object.keys(provisional).length === 0
  const presentationPhase = matchPresentationPhase(match.status, resolving)
  const showGame = presentationPhase === 'game'
  // Par-dessus tout le reste : l'échéance serveur de 30 s court même quand les
  // paramètres ou le signalement sont ouverts, et la fenêtre y restait cachée —
  // on pouvait perdre sans l'avoir vue (relevé le 19/09/2026).
  // Un indice occupe le tour : la relance est refusée (canUseReroll), le bouton le montre.
  const hintActiveThisTurn = match.hint?.playerId === playerId && match.hint.turnNumber === match.turnNumber
  const stillThere = showGame && !turnAlert
    ? stillTherePrompt({
      status: match.status,
      pace: match.pace,
      missed: myInactivity,
      isMyTurn,
      justOpened: openingTurn.current?.matchId === match.id && openingTurn.current.turnNumber === match.turnNumber,
      // La réponse vue par le serveur, ou celle qu'on vient de donner et qu'il
      // n'a pas encore renvoyée.
      acknowledged: Math.max(stillThereAck, match.presenceAck?.[playerId] ?? 0),
      presenceDeadline: match.presenceDeadline,
    })
    : null
  const repondrePresent = (missed: number) => {
    noterActivite()
    // On ne referme la fenêtre QU'À la confirmation du serveur (20/09/2026).
    // Elle se fermait d'abord, avant l'aller-retour : sur un réseau qui hoquette,
    // le joueur voyait sa réponse acceptée, le serveur n'avait rien reçu, et la
    // partie tombait « Tu n'as pas répondu à temps » quinze secondes plus tard.
    // En attendant, le bouton montre qu'il travaille (`presenceEnvoi`).
    setPresenceEnvoi(missed)
    void confirmMatchPresence(playerId, match.id)
      .then(etat => { setStillThereAck(missed); applyMatchState(etat) })
      .catch(() => {
        // Échec : la fenêtre reste ouverte avec son décompte, et le sondage
        // reprend la main. Le joueur peut retoucher le bouton.
        setError('Ta réponse n’est pas partie. Réessaie.')
        pollingRef.current?.wake()
      })
      .finally(() => setPresenceEnvoi(null))
  }

  return <main className={`app-shell multiplayer-shell ${turnAlert ? 'turn-alerting' : ''} ${resolving ? 'is-resolving' : ''} ${presentationPhase === 'result' ? 'is-finished' : ''}`}>
    <header>{/* La flèche ne sert qu'à quitter une partie EN COURS : sur l'écran de
      résultat, elle restait affichée, grisée, sans rien faire (retiré à la
      demande du propriétaire, 19/09/2026). Une case vide garde le logo centré. */}
      {match.status === 'active' ? <button type="button" aria-label={guidee ? 'Passer le tutoriel' : 'Options de sortie'} onClick={() => guidee ? passerLeGuide() : setLeaveOpen(true)}><ArrowLeft /></button> : <span aria-hidden="true" />}<img className="game-brand-logo" src={assetUrl('/assets/motman-logo-v2.webp')} alt="MotMan" /><button type="button" aria-label="Paramètres" onClick={() => setOptionsOpen(true)}><Settings /></button></header>
    {showGame ? <><section className={`scoreboard ${match.calme ? 'is-seul' : ''}`}>{match.calme ? null : <><DuelPlayer couleur={opponent?.couleurPseudo} name={opponentName} title={nomDuTitre(opponent?.titleId, titres.catalogue)} detail={opponentLevel ? `Niv. ${opponentLevel}` : undefined} score={opponentScore} initials={playerInitials(opponentName)} avatarId={match.bot?.avatarId ?? opponent?.avatarId} frameId={match.bot?.frameId ?? opponent?.frameId} animationId={opponent?.animationId} active={match.status === 'active' && (revelationEnCours ? revelationEnCours === opponentId : turnHasStarted && !assignedToMe)} /><div className={`turn ${turnPhase.urgent && isMyTurn ? 'urgent' : ''} ${isAsync ? 'async-turn' : ''} ${turnAlert ? 'your-turn-pulse' : ''}`}><TurnTimer match={match} resolving={resolving} /><strong className={isRoutineTurnStatus(status) ? 'turn-status-routine' : undefined} aria-live="polite">{status}</strong></div></>}<DuelPlayer reste={match.calme && grid ? grid.cells.filter(cellule => cellule.kind === 'letter').length - Object.keys(match.board).length : undefined} couleur={abonnePlus.couleurPseudo} name={identity.current.displayName.trim() || 'Toi'} title={match.calme ? null : titres.mien} detail={match.calme ? match.themeChoisi ? nomAffiche(match.themeChoisi) : 'Au calme' : `Niv. ${myLevel}`} score={myScore} initials={playerInitials(identity.current.displayName)} avatarId={playerCosmetics.current.equippedAvatarId} frameId={playerCosmetics.current.equippedFrameId} animationId={playerCosmetics.current.equippedAnimationId} active={match.status === 'active' && (revelationEnCours ? revelationEnCours === playerId : isMyTurn)} player onPortrait={match.status === 'active' && !match.calme && !guidee ? emotes.ouvrir : undefined} /></section>
      {emotes.calque}
    </> : null}
    {questDone ? <QuestAchieved key={questDone.cle} titre={questDone.titre} close={() => setQuestDone(null)} /> : null}
    {/* Le bandeau ne survit pas à la partie : plus aucun sondage ne vient
        l'effacer une fois le match terminé (matchPollDelay rend -1), et
        « Connexion interrompue » restait collé sous l'écran de victoire
        (relevé le 20/09/2026). */}
    {error && showGame ? <p className="duel-error" role="alert">{error}</p> : null}
    {showGame ? <section className="board-wrap" aria-label="Grille multijoueur" style={{ '--board-columns': grid.columns, '--board-rows': grid.rows } as CSSProperties}><div ref={fitBoardRef} className={`board ${focusedWordCells.size ? 'has-clue-focus' : ''}`} style={{ '--board-columns': grid.columns, '--board-rows': grid.rows, '--board-aspect': `${grid.columns} / ${grid.rows}` } as CSSProperties}>
      {grid.cells.map((cell, index) => {
        // Case noire (grilles à thème) : rien à y poser, rien à y lire.
        if (cell.kind === 'blocked') return <div className="cell blocked" key={index} aria-hidden="true" />
        if (cell.kind === 'clue') {
          const entries = [...cell.entries].sort((left, right) => Number(left.direction === 'down') - Number(right.direction === 'down'))
          // Une case de définition VIDE ne porte le logo qu'en haut à gauche.
          // Les grilles à thème en comptent huit : huit logos sur le plateau,
          // c'était du bruit. Ailleurs elles se lisent comme des cases noires.
          if (!entries.length && index !== 0) return <div className="cell blocked" key={index} aria-hidden="true" />
          const row = Math.floor(index / grid.columns)
          const column = index % grid.columns
          return <div className={`cell clue clue-tone-${(row + column) % 4} ${entries.length > 1 ? 'double-clue' : ''} ${entries.length ? '' : 'corner-clue'}`} key={index} data-clue-cell={index}>{entries.map(entry => <button type="button" className={`clue-entry ${entry.image ? 'image-entry' : ''} ${grid.ombres ? 'is-ombres' : ''}`} key={entry.wordId} aria-label={`Agrandir la définition ${entry.text || entry.image?.alt || ''}`} onClick={event => { noterActivite(); setOrigineDefinition(event.currentTarget.getBoundingClientRect()); setExpandedClue(entry) }}>{entry.image ? <ImageDeLaDefinition image={entry.image} /> : <span className="clue-text">{compactClue(entry.text)}</span>}<b aria-hidden="true">{entry.direction === 'across' ? '→' : '↓'}</b></button>)}</div>
        }
        const confirmed = plateauAffiche[index]
        const localTile = provisional[index]
        const failedLetter = revealedWrong[index]
        const confirmedHintHidden = Boolean(confirmed && (hintFlight?.cellIndex === index || hintRequesting && match.hint?.playerId === playerId && match.hint.cellIndex === index))
        const letter = confirmed && !confirmedHintHidden ? confirmed.letter : !failedLetter && !confirmed ? localTile?.letter : undefined
        const wordRewardClass = wordHighlight?.cells.has(index) ? `word-reward-cell word-reward-cell--${wordHighlight.owner}` : ''
        const ownershipClass = confirmed ? confirmed.playerId === playerId ? 'confirmed-player' : 'confirmed-opponent' : ''
        return <button type="button" key={index} data-cell={index} data-confirmed={confirmed ? 'true' : 'false'} aria-disabled={Boolean(confirmed || (!canAct && !localTile))} tabIndex={confirmed ? -1 : canAct || localTile ? 0 : -1} aria-label={`Case ${index + 1}${confirmed ? ` · ${confirmed.letter} validée` : lettresEnDirect[index] ? ` · ${lettresEnDirect[index]} posée par ${opponentName}` : ''}`} className={`cell slot ${ownershipClass} ${localTile && !confirmed && !failedLetter && !(drag?.glisse && drag.tile.id === localTile.id) ? 'pending' : ''} ${wordRewardClass} ${focusedWordCells.has(index) ? 'clue-focus' : ''} ${hintFlight?.cellIndex === index ? 'hint-awaiting' : ''} ${autoHintCell === index ? 'hint-auto-placed' : ''} ${dropTarget === index ? 'drop-target' : ''} ${greenCells.has(index) ? 'correct' : ''} ${orangeCells.has(index) ? 'bot-play' : ''} ${wrongCells.has(index) ? 'wrong' : ''}`} onClick={() => confirmed ? undefined : localTile ? reprendreAuToucher(index, localTile) : selected && poserAuToucher(selected, index)}>
          {letter ? <span className={`letter-only ${confirmed ? 'locked confirmed-letter' : localTile && !failedLetter ? 'stable-provisional-letter' : ''} ${confirmed?.playerId === playerId ? 'owned-by-player' : confirmed ? 'owned-by-opponent' : ''} ${failedLetter ? 'failed-reveal-letter' : ''} ${drag?.glisse && drag.tile.id === localTile?.id ? 'drag-source' : ''}`} onPointerDown={event => localTile && !confirmed && !failedLetter && pointerDown(event, localTile, index)} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerCancel}>{letter}</span> : null}
        </button>
      })}
      <StableBoardLetters cellCount={grid.cells.length} board={plateauAffiche} provisional={provisional} failed={revealedWrong} playerId={playerId} hiddenCell={hiddenStableLetterCell} draggedTileId={drag?.glisse ? drag.tile.id : null} enDirect={lettresEnDirect} />
      <BoardWordHighlight highlight={wordHighlight} columns={grid.columns} rows={grid.rows} />
      <BoardScoreEffects effects={scoreEffects} columns={grid.columns} rows={grid.rows} />
    </div></section> : null}
    {showGame ? <>
      <section className={`rack-area ${!isMyTurn && lectureRestante === null ? 'duel-rack-waiting' : ''}`}>
        {turnAlert && !match.calme ? <div className="turn-ready-flash" role="status"><span>À toi</span></div> : null}{lectureRestante !== null ? <div className="rack-heading is-lecture" role="status">{isMyTurn ? <><strong>À toi, quand tu veux</strong><span>Ton chrono part à ta première lettre.</span></> : <><strong>Lis la grille</strong><span>{match.chaine ? `${SECONDES_DU_TOUR_DE_CHAINE} s par tour · une erreur et ça passe` : 'Touche une définition pour l’agrandir.'}</span></>}</div> : <div className="rack-heading"><strong>{match.calme || (isMyTurn && chaineDeLaFile === null) ? 'Tes lettres' : `${opponentName} joue…`}{!match.calme && isMyTurn && chaineDeLaFile === null ? <button type="button" className="rack-bonus-info" aria-label="Règle du bonus chevalet" aria-expanded={bonusExplique} onClick={() => setBonusExplique(valeur => !valeur)}>i</button> : null}</strong><span>{match.calme ? 'Une lettre posée, une lettre de plus' : match.chaine ? bonusExplique ? REGLE_DE_LA_CHAINE : ligneDeChaine(chaineDeLaFile ?? (match.chaine.tour === match.turnNumber ? match.chaine.lettres.length : 0), isMyTurn && chaineDeLaFile === null, avisDeLettre) : bonusExplique ? 'Les 5 lettres justes en un tour, sans indice : 5 points de plus.' : isMyTurn ? premiereVraiePartie ? phraseDuPremierTour(match.turnNumber) : '' : 'Prépare ton prochain coup'}</span></div>}<div className={`rack ${dropTarget === -1 ? 'rack-drop' : ''} ${rackRolling ? 'is-rerolling' : ''} ${match.chaine ? 'is-chaine' : ''}`} data-rack="true" aria-label="Lettres disponibles">
        {rack.map(tile => <div className="rack-slot" key={tile.id}>{!placedIds.has(tile.id) ? <button type="button" data-rack-letter={tile.letter} data-rack-id={tile.id} disabled={!canAct || resolving} aria-label={`Lettre ${tile.letter}`} className={`rack-letter ${selected?.id === tile.id ? 'selected' : ''} ${drag?.glisse && drag.tile.id === tile.id ? 'drag-source' : ''}`} onClick={() => { noterActivite(); setSelected(current => current?.id === tile.id ? null : tile) }} onPointerDown={event => pointerDown(event, tile, 'rack')} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerCancel}>{tile.letter}</button> : null}</div>)}
        {Array.from({ length: Math.max(0, 5 - rack.length) }, (_, index) => <div className="rack-slot" aria-hidden="true" key={`empty-${index}`} />)}
        {match.chaine ? null : <button className="reroll-button" type="button" data-idle-cue={idleCue.reroll ? 'true' : undefined} onClick={() => void rerollRack()} disabled={!canAct || resolving || rerollRequesting || rerollUsedInMatch || Object.keys(provisional).length > 0 || hintActiveThisTurn} aria-label={rerollUsedInMatch ? 'Relance déjà utilisée pendant cette partie' : 'Relancer les lettres'} title={rerollUsedInMatch ? 'Relance déjà utilisée' : 'Relancer les lettres'}><Shuffle /></button>}
      </div>{rackBonusEffect ? <div key={rackBonusEffect.id} className={`rack-bonus-pop rack-bonus-pop--${rackBonusEffect.owner}`} role="status" aria-live="polite">+{rackBonusEffect.points}</div> : null}</section>
      <div className={`turn-actions ${match.chaine ? 'is-chaine' : ''}`}>{match.calme ? <button className="hint-button" type="button" onClick={requestHint} disabled={!canAct || resolving || hintRequesting} title="Un indice, autant que tu veux"><Lightbulb />Indice</button> : match.chaine ? null : <button className="hint-button" type="button" data-idle-cue={idleCue.hint ? 'true' : undefined} onClick={requestHint} disabled={!canAct || resolving || hintRequesting || hintUsedInMatch} title={hintUsedInMatch ? 'Tes trois indices sont utilisés' : `Utiliser un indice · il t’en reste ${indicesQuiRestent} sur ${INDICES_PAR_PARTIE}`}><Lightbulb />Indice{hintUsedInMatch ? null : <em className="hint-left" aria-hidden="true">{indicesQuiRestent}</em>}</button>}{match.calme ? null : <button className={`validate ${isMyTurn && !resolving && rienAValider ? 'is-pass' : ''} ${!isMyTurn ? 'is-waiting' : ''}`} type="button" onClick={() => void validate(false)} disabled={!canAct || resolving || lettreEnVol} title={isMyTurn && rienAValider && !match.chaine ? 'Aucune lettre posée : ton tour passera sans marquer de point' : undefined}>{isMyTurn ? <Check /> : <Hourglass />}{isMyTurn ? resolving ? 'Résultats…' : rienAValider ? 'Passer mon tour' : 'Valider' : lectureRestante !== null ? assignedToMe ? 'Tu commences' : `${opponentName} commence` : `Au tour de ${opponentName}`}</button>}</div>
    </> : guidee ? <FinDeLaPartieGuidee partie={match} joueur={playerId} adversaire={opponentName} rentrer={onHome} /> : <ResultPanel match={match} playerId={playerId} opponentName={opponentName} onExit={onExit} onHome={onHome} onEpicerie={onEpicerie} rejouer={onRejouer} rejouerPlus={rejouerPlus} rejouerClassee={onRejouerClassee} revanche={revancheProposable ? { etat: revanche, erreur: erreurRevanche, proposer: () => void proposerRevanche(), annuler: () => void annulerRevanche() } : undefined} />}
    {drag?.glisse ? <div ref={ghostRef} className="drag-ghost" style={{ left: drag.x, top: drag.y }}>{drag.tile.letter}</div> : null}
    {hintFlight ? <span className="hint-flight" style={{ left: hintFlight.fromX, top: hintFlight.fromY, '--hint-dx': `${hintFlight.deltaX}px`, '--hint-dy': `${hintFlight.deltaY}px`, '--hint-mid-x': `${hintFlight.deltaX * .7}px`, '--hint-mid-y': `${hintFlight.deltaY * .7 - 10}px` } as CSSProperties}>{hintFlight.letter}</span> : null}
    {match.pause ? <RankedMatchPausedOverlay opponentName={opponentName} expiresAt={match.pause.expiresAt} /> : null}
    {expandedClue ? <ClueZoom entry={expandedClue} origine={origineDefinition} longueur={focusedWordCells.size} enHaut={ficheEnHaut} onClose={() => setExpandedClue(null)} /> : null}
    {leaveOpen ? <LeaveMatchPanel opponentName={opponentName} isAsync={Boolean(isAsync)} isDaily={Boolean(match.isDaily)} calme={Boolean(match.calme)} cancel={() => setLeaveOpen(false)} continueLater={isAsync ? onHome : undefined} leave={() => void leave()} /> : null}
    {optionsOpen ? <GameOptionsOverlay close={() => setOptionsOpen(false)} report={match.bot ? undefined : () => setReportOpen(true)} leaveMatch={match.status === 'active' ? () => setLeaveOpen(true) : undefined} /> : null}
    {reportOpen && !match.bot ? <ReportPlayerOverlay playerName={opponentName} close={() => setReportOpen(false)} submit={(reason, details) => reportPlayer(opponentId, reason, details, match.id)} /> : null}
    {/* Une VRAIE fenêtre, qui attend oui ou non (propriétaire, 20/09/2026).
        Elle passe sous « Tu es toujours là ? », qui décide d'une partie en cours. */}
    {guidee && showGame && match.status === 'active'
      ? <CoachGuide vue={{ partie: match, joueur: playerId, posees: lettresPosees, revelation: resolving }} reveiller={reveillerLaPartie} passer={passerLeGuide} />
      : null}
    {classeCherche && !guidee && match.status === 'active' ? <RankedSeekerDialog
      pace={match.pace === 'async' ? 'async' : 'realtime'}
      calme={Boolean(match.calme)}
      refuser={() => { classeRefuse.current = true; setClasseCherche(false) }}
      rejoindre={() => { setClasseCherche(false); onRejoindreClasse?.() }}
    /> : null}
    {stillThere ? <StillThereDialog prompt={stillThere} isDaily={Boolean(match.isDaily)} envoi={presenceEnvoi === stillThere.missed} confirm={() => repondrePresent(stillThere.missed)} expire={() => pollingRef.current?.wake()} /> : null}
    {invitationRecue && presentationPhase === 'result'
      ? <MatchInvitationPanel invitation={invitationRecue} busy={reponseInvitation} accept={() => void repondreInvitation(invitationRecue, 'accept')} decline={() => void repondreInvitation(invitationRecue, 'decline')} />
      : null}
    {erreurInvitation && presentationPhase === 'result' ? <p className="result-feedback-error" role="alert">{erreurInvitation}</p> : null}
  </main>
}
