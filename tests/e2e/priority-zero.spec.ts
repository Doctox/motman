import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { E2E_PRESENCE_WINDOW_MS, E2E_TURN_DURATION_MS } from '../../playwright.config'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { lireCatalogueRuntime } from '../../scripts/lib/catalogue.mjs'

// Le serveur de test, au port choisi par playwright.config.ts. En dur, les
// requêtes hors page (Origin, baseURL) visaient encore 4175 quand la suite
// tournait ailleurs, et le serveur refusait l'origine.
const SERVEUR_TEST = `http://127.0.0.1:${process.env.MOTMAN_E2E_PORT ?? '4175'}`

type Identity = {
  version: 1
  playerId: string
  displayName: string
  accountType: 'guest'
  createdAt: string
}

type CatalogGrid = {
  id: string
  size?: number
  columns?: number
  rows?: number
  words: Array<{ answer: string; cells: number[][] }>
}

type MatchState = {
  id: string
  gridId: string
  pace: 'realtime' | 'async'
  playerIds: [string, string]
  currentPlayerId: string
  turnNumber: number
  turnStartedAt: string
  turnEndsAt: string
  board: Record<string, { letter: string; playerId: string }>
  racks: Record<string, string[]>
  scores: Record<string, number>
  inactivity: Record<string, number>
  presenceDeadline?: string | null
  hint: null | { playerId: string; cellIndex: number; letter: string; turnNumber: number }
  lastTurn: null | { id: string; playerId: string; turnNumber: number; correct: number[] }
  status: 'active' | 'finished'
  winnerId: string | null
  finishReason: 'completed' | 'timeout' | 'forfeit' | null
  updatedAt: string
}

// Le même catalogue que le serveur de dev (vrai ou fixture) : scripts/lib/catalogue.mjs.
// En CI, c'est toujours la fixture — des grilles déjà publiques — pour que les
// traces et captures d'un échec, publiées en artefact, ne montrent rien d'autre.
const catalog = lireCatalogueRuntime().catalogue as { grids: CatalogGrid[] }
let identitySequence = 0

function newIdentity(label: string): Identity {
  identitySequence += 1
  const suffix = ` ${identitySequence}`
  const boundedLabel = Array.from(label)
    .slice(0, 16 - Array.from(suffix).length)
    .join('')
    .trimEnd()
  return {
    version: 1,
    playerId: `guest_${randomUUID()}`,
    displayName: `${boundedLabel}${suffix}`,
    accountType: 'guest',
    createdAt: new Date().toISOString(),
  }
}

async function register(request: APIRequestContext, identity: Identity): Promise<void> {
  void request
  const isolated = await playwrightRequest.newContext({
    baseURL: SERVEUR_TEST,
    extraHTTPHeaders: { Origin: SERVEUR_TEST },
  })
  const bootstrap = await isolated.post('/api/auth/bootstrap', { data: { identity } })
  expect(bootstrap.ok()).toBe(true)
  const response = await isolated.post('/api/social/register', {
    data: {
      displayName: identity.displayName,
      avatarId: 'plume-originelle',
      frameId: 'cadre-ivoire',
      animationId: 'aucune',
    },
  })
  expect(response.ok()).toBe(true)
  await isolated.dispose()
}

/**
 * `turnMs` donne à CETTE partie un tour sur mesure (serveur de test seulement).
 * À réserver aux tests qui jouent à l'écran : le chronomètre court alors
 * pendant que Playwright clique, et sur une machine chargée il gagne.
 */
async function createNormalMatch(request: APIRequestContext, pace: 'realtime' | 'async', label: string, turnMs?: number) {
  const first = newIdentity(`${label} A`)
  await register(request, first)
  const second = newIdentity(`${label} B`)
  await register(request, second)

  const waiting = await request.post('/api/matches/search', { data: { playerId: first.playerId, pace } })
  if (!waiting.ok()) throw new Error(`Première recherche refusée (${waiting.status()}) : ${await waiting.text()}`)
  const paired = await request.post('/api/matches/search', { data: { playerId: second.playerId, pace, turnMs } })
  if (!paired.ok()) throw new Error(`Seconde recherche refusée (${paired.status()}) : ${await paired.text()}`)
  const payload = await paired.json() as { matchId: string | null }
  expect(payload.matchId).toBeTruthy()
  return { first, second, matchId: String(payload.matchId) }
}

async function createAsyncMatchesForPlayer(request: APIRequestContext, count: number, label: string) {
  const player = newIdentity(`${label} J`)
  await register(request, player)
  const matches: Array<{ matchId: string; opponent: Identity }> = []

  for (let index = 0; index < count; index += 1) {
    const opponent = newIdentity(`${label} A${index + 1}`)
    await register(request, opponent)
    const waiting = await request.post('/api/matches/search', { data: { playerId: player.playerId, pace: 'async' } })
    expect(waiting.ok()).toBe(true)
    const paired = await request.post('/api/matches/search', { data: { playerId: opponent.playerId, pace: 'async' } })
    expect(paired.ok()).toBe(true)
    const payload = await paired.json() as { matchId: string | null }
    expect(payload.matchId).toBeTruthy()
    matches.push({ matchId: String(payload.matchId), opponent })
  }

  return { player, matches }
}

async function loadMatch(request: APIRequestContext, playerId: string, matchId: string): Promise<MatchState> {
  const url = `/api/matches/match/${encodeURIComponent(matchId)}?playerId=${encodeURIComponent(playerId)}`
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await request.get(url)
      expect(response.ok()).toBe(true)
      return response.json() as Promise<MatchState>
    } catch (error) {
      lastError = error
      if (attempt < 2) await new Promise(resolvePromise => setTimeout(resolvePromise, 150 * (attempt + 1)))
    }
  }
  throw lastError
}

function solutionFor(gridId: string): Map<number, string> {
  const grid = catalog.grids.find(candidate => candidate.id === gridId)
  if (!grid) throw new Error(`Grille ${gridId} introuvable dans le catalogue de test`)
  const columns = grid.columns ?? grid.size
  if (!columns) throw new Error(`Dimensions absentes pour ${grid.id}`)
  const solution = new Map<number, string>()
  grid.words.forEach(word => word.cells.forEach(([row, column], offset) => solution.set(row * columns + column, word.answer[offset])))
  return solution
}

function playablePlacements(match: MatchState): Array<{ cellIndex: number; letter: string }> {
  const solution = solutionFor(match.gridId)
  const occupied = new Set(Object.keys(match.board).map(Number))
  const usedCells = new Set<number>()
  return (match.racks[match.currentPlayerId] ?? []).flatMap(letter => {
    const cellIndex = [...solution.entries()].find(([index, expected]) => expected === letter && !occupied.has(index) && !usedCells.has(index))?.[0]
    if (cellIndex === undefined) return []
    usedCells.add(cellIndex)
    return [{ cellIndex, letter }]
  })
}

async function submitTurn(request: APIRequestContext, match: MatchState, placements: Array<{ cellIndex: number; letter: string }>, automatic = false) {
  const waitForStart = new Date(match.turnStartedAt).getTime() + 10 - Date.now()
  if (waitForStart > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, waitForStart))
  // La fenêtre de lecture laisse la connexion au repos plus longtemps que le serveur
  // de test ne la garde ouverte : `read ECONNRESET`, jamais vu du côté du jeu.
  const response = await request.post('/api/matches/turn', {
    data: { playerId: match.currentPlayerId, matchId: match.id, turnNumber: match.turnNumber, placements, automatic },
    maxRetries: 2,
  })
  expect(response.ok()).toBe(true)
  return response.json() as Promise<{ match: MatchState; result: NonNullable<MatchState['lastTurn']> }>
}

async function openGame(browser: Browser, identity: Identity, matchId: string, viewport: { width: number; height: number }, expectBoard = true): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport })
  await context.addInitScript(storedIdentity => {
    localStorage.setItem('motman-player-v1', JSON.stringify(storedIdentity))
    localStorage.setItem('motman-first-run-tutorial', JSON.stringify({ version: 99, completedAt: '2026-07-30T12:00:00.000Z' }))
    localStorage.setItem('motman:mot-du-createur', new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()))
  }, identity)
  const page = await context.newPage()
  await page.goto(`/#partie=${encodeURIComponent(matchId)}`)
  if (expectBoard) await expect(page.locator('.board')).toBeVisible()
  return { context, page }
}

/**
 * Attend que l'écran de partie soit RÉELLEMENT jouable.
 *
 * L'éclair « À vous ! » se monte un instant APRÈS le plateau, et il désactive le
 * chevalet le temps de son passage (`canAct` est faux tant qu'il est là). Or un
 * bouton `disabled` n'accepte rien : ni clic forcé, ni événement pointeur, ni
 * contact tactile. Deux pièges en découlent, et les deux ont fait relancer la CI :
 *
 *   • `toBeHidden()` sur l'éclair passe tant qu'il n'est PAS ENCORE MONTÉ ;
 *   • un chevalet actif ne prouve rien non plus — il l'est aussi dans la fenêtre
 *     qui sépare l'effet React de son rendu, juste AVANT l'éclair.
 *
 * Seul l'éclair VU PUIS PARTI tranche : il ne revient plus pour ce tour. On exige
 * ensuite le chevalet actif, qui est la condition dont le geste a besoin.
 */
async function attendreTourJouable(page: Page, lettre: Locator): Promise<void> {
  // L'ÉCLAIR N'EST PAS UNE DÉCORATION : C'EST LE SIGNAL DU CHANGEMENT DE TOUR.
  //
  // Deux tentatives pour le contourner ont échoué le 17/09/2026, chacune d'une
  // façon différente. Elles sont notées ici pour qu'on ne les refasse pas.
  //
  // CE QUI NE VA PAS AUJOURD'HUI. L'éclair ne dure que 1,8 s. Quand une machine
  // chargée rate cette fenêtre, `toBeVisible` attend ses douze secondes, soit
  // le tour entier ; le joueur le laisse expirer, et après trois fois la partie
  // se termine. Quatre déploiements bloqués au hasard dans la journée, toujours
  // sur « une quête finie pendant la partie » — la capture du CI disait « Vous
  // avez laissé expirer trois de vos tours », 0 à 20.
  //
  // TENTATIVE 1, SUPPRIMER L'ATTENTE. Elle servait aussi à laisser le plateau
  // se poser : « un indice évite une lettre déjà posée » est passé de 3 succès
  // sur 3 à 1 échec sur 3 sur WebKit.
  //
  // TENTATIVE 2, LA BORNER à deux secondes. Verte en local, elle a fait tomber
  // DEUX tests WebKit au premier passage en CI. La trace le dit : la lettre
  // restait désactivée douze secondes pendant que son `data-rack-id` passait de
  // `duel-2` à `duel-4`. Les tours défilaient — parce que l'éclair n'était pas
  // seulement une stabilisation, c'était le signal « le tour vient de passer à
  // toi ». Le borner, c'est rendre la main avant que le tour ait tourné.
  //
  // CE QU'IL FAUDRAIT. Se synchroniser sur le TOUR (l'état serveur, que
  // l'appelant connaît déjà) plutôt que sur son annonce à l'écran, puis
  // n'attendre l'éclair que comme confirmation, sans lui laisser le tour.
  //
  // CE QU'ON A FAIT EN ATTENDANT (21/09/2026). Plutôt que de toucher à cette
  // aide — deux tentatives, deux régressions —, on a retiré l'ENJEU : le test
  // des quêtes se joue maintenant sur un tour de deux minutes (`turnMs`), où
  // une attente ratée coûte douze secondes au lieu de coûter la partie. Les
  // autres appelants gardent leurs douze secondes, donc cette aide reste
  // fragile pour eux : n'appelle-la QUE juste après un changement de tour,
  // jamais quand le tour est déjà en cours — l'éclair ne reviendra pas.
  const eclair = page.locator('.turn-ready-flash')
  await expect(eclair).toBeVisible()
  await expect(eclair).toBeHidden()
  await expect(lettre).toBeEnabled()
}

/**
 * Rend la main à l'observé avec un tour ENTIER devant lui.
 *
 * Le serveur de test raccourcit le tour illimité à vingt secondes
 * (`MOTMAN_ASYNC_TURN_DURATION_MS`). Ouvrir la page sur son propre tour en
 * mange déjà la moitié — chargement, session, grille —, et le reste ne suffit
 * plus aux gestes lents (attendre l'éclair, viser une case). On ouvre donc la
 * page pendant le tour de l'ADVERSAIRE, l'adversaire PASSE, et l'observé
 * hérite d'un tour neuf qui commence sous ses yeux.
 *
 * Passer, et non plus laisser expirer : depuis le 18/09/2026, un tour de 24 h
 * laissé passer en illimité est un abandon (src/gameRules.ts) — la partie
 * s'arrêterait là. Et passer JUSTE AVANT l'échéance : en illimité, la page ne
 * relit la partie qu'à la fin du tour en cours (matchPollDelay). Passé plus
 * tôt, l'observé ne découvrirait son tour qu'à moitié écoulé.
 */
async function rendreLaMainA(request: APIRequestContext, matchId: string, joueur: Identity, enCours: MatchState): Promise<MatchState> {
  const attente = new Date(enCours.turnEndsAt).getTime() - 400 - Date.now()
  if (attente > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, attente))
  await submitTurn(request, enCours, [], false)
  const apres = await loadMatch(request, joueur.playerId, matchId)
  expect(apres.currentPlayerId).toBe(joueur.playerId)
  return apres
}

test('un indice évite une lettre déjà posée mais pas encore validée', async ({ browser, request }, testInfo) => {
  const { first, second, matchId } = await createNormalMatch(request, 'async', 'Indice utile')
  const initial = await loadMatch(request, first.playerId, matchId)
  const actor = initial.currentPlayerId === first.playerId ? second : first
  const { context, page } = await openGame(browser, actor, matchId, { width: 390, height: 844 })
  try {
    const aJouer = await rendreLaMainA(request, matchId, actor, initial)
    const placement = playablePlacements(aJouer)[0]
    expect(placement).toBeTruthy()
    const lettre = page.getByRole('button', { name: `Lettre ${placement.letter}` }).first()
    await attendreTourJouable(page, lettre)
    await lettre.click({ force: true })
    const provisionalCell = page.locator(`[data-cell="${placement.cellIndex}"]`)
    await provisionalCell.click({ force: true })
    await expect(provisionalCell).toContainText(placement.letter)

    // `exact` : une définition peut contenir le mot (« Indice de l'essence », vu le
    // 15/10/2026) et son bouton d'agrandissement s'appelle alors « … Indice … ».
    await page.getByRole('button', { name: 'Indice', exact: true }).click({ force: true })
    await expect(page.locator('.slot.hint-auto-placed')).toBeVisible()
    await expect(provisionalCell).toContainText(placement.letter)
    await expect(provisionalCell).toHaveAttribute('data-confirmed', 'false')

    const hinted = await loadMatch(request, actor.playerId, matchId)
    expect(hinted.hint).not.toBeNull()
    expect(hinted.hint?.cellIndex).not.toBe(placement.cellIndex)
    expect(hinted.board[String(placement.cellIndex)]).toBeUndefined()
    await page.screenshot({ path: `output/quality/hint-skips-provisional-${testInfo.project.name}.png`, fullPage: false })
  } finally {
    await context.close()
  }
})

test('après une attente, l’indice et le mélange se signalent — et se taisent au premier geste', async ({ browser, request }, testInfo) => {
  // Relevé en base le 16/09/2026 : l'indice sert dans 10 % des parties solo, le
  // mélange dans 5 %, et dans aucune partie multijoueur. Les deux boutons se
  // mettent maintenant en valeur après une attente sans le moindre geste
  // (src/game/idleAssist.ts ; 25 s en production, 3 s sur ce serveur de test).
  const { first, second, matchId } = await createNormalMatch(request, 'async', 'Aide visible')
  const initial = await loadMatch(request, first.playerId, matchId)
  // On observe celui qui ATTEND son tour : son tour commencera à un instant que
  // ce test choisit, et il aura alors les vingt secondes entières du serveur de
  // test devant lui. Ouvrir directement sur un tour déjà entamé ne laisserait
  // que ce qu'en aurait laissé le chargement de la page.
  const spectateur = initial.currentPlayerId === first.playerId ? second : first
  const { context, page } = await openGame(browser, spectateur, matchId, { width: 390, height: 844 })
  const indice = page.getByRole('button', { name: 'Indice', exact: true })
  const melange = page.getByRole('button', { name: 'Relancer les lettres' })

  try {
    // Pendant le tour de l'adversaire, aucune aide ne se signale : elles ne
    // servent à rien tant qu'on ne peut pas jouer.
    await expect(indice).not.toHaveAttribute('data-idle-cue')
    await expect(melange).not.toHaveAttribute('data-idle-cue')

    // L'adversaire garde la main presque tout son tour, puis passe ; celui du
    // joueur observé démarre ici. (Laisser expirer serait un abandon depuis le
    // 18/09/2026 : la partie s'arrêterait.)
    const avantEcheance = new Date(initial.turnEndsAt).getTime() - 900 - Date.now()
    if (avantEcheance > 0) await page.waitForTimeout(avantEcheance)
    await submitTurn(request, initial, [], false)

    // Le « À vous ! » n'est pas une action : l'attente court déjà sous lui.
    await expect(page.locator('.turn-ready-flash')).toBeVisible()
    await expect(page.locator('.turn-ready-flash')).toBeHidden()
    await expect(indice).not.toHaveAttribute('data-idle-cue')

    await expect(indice).toHaveAttribute('data-idle-cue', 'true')
    await expect(melange).toHaveAttribute('data-idle-cue', 'true')
    await page.screenshot({ path: `output/quality/idle-assist-cue-${testInfo.project.name}.png`, fullPage: false })

    // Animations coupées dans MotMan (Menu → Paramètres → Animations, qui pose
    // `data-motion="off"` et éteint TOUTES les animations de la page) : l'anneau
    // doit rester allumé, fixe — et non disparaître avec la respiration qui le
    // portait. Le réglage de l'appareil, lui, ne décide plus de rien.
    const anneau = async () => indice.evaluate(element => {
      const style = getComputedStyle(element, '::after')
      return { animation: style.animationName, opacity: Number(style.opacity), bord: parseFloat(style.borderTopWidth) }
    })
    expect((await anneau()).animation).toBe('idleAssistRing')
    const reglerAnimations = (actives: boolean) => page.evaluate(valeur => {
      const preferences = { effects: true, vibration: true, animations: valeur }
      localStorage.setItem('motman-sensory-preferences-v1', JSON.stringify(preferences))
      window.dispatchEvent(new CustomEvent('motman:sensory-preferences', { detail: preferences }))
    }, actives)
    await reglerAnimations(false)
    const immobile = await anneau()
    expect(immobile.animation).toBe('none')
    expect(immobile.opacity).toBe(1)
    expect(immobile.bord).toBeGreaterThan(1)
    await reglerAnimations(true)

    // Le premier geste les éteint toutes les deux — ici, choisir une lettre.
    await page.locator('.rack-letter').first().click({ force: true })
    await expect(indice).not.toHaveAttribute('data-idle-cue')
    await expect(melange).not.toHaveAttribute('data-idle-cue')
    // Éteintes par le GESTE, pas par un tour qui se serait terminé entre-temps.
    await expect(indice).toBeEnabled()
  } finally {
    await context.close()
  }
})

test('la partie native reste cadrée au-dessus des commandes système Android', async ({ browser, browserName, request }) => {
  test.skip(browserName !== 'chromium', 'Le mode natif Android utilise Chromium WebView.')
  const { first, matchId } = await createNormalMatch(request, 'async', 'Cadre natif')
  const { context, page } = await openGame(browser, first, matchId, { width: 390, height: 796 })

  try {
    await page.evaluate(() => document.documentElement.classList.add('native-runtime'))
    const geometry = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>('.multiplayer-shell')
      const board = document.querySelector<HTMLElement>('.board')
      const rack = document.querySelector<HTMLElement>('.rack')
      const actions = document.querySelector<HTMLElement>('.turn-actions')
      if (!shell || !board || !rack || !actions) throw new Error('Surface de jeu incomplète')
      return {
        viewportHeight: window.innerHeight,
        documentHeight: document.documentElement.scrollHeight,
        shell: shell.getBoundingClientRect().toJSON(),
        board: board.getBoundingClientRect().toJSON(),
        rack: rack.getBoundingClientRect().toJSON(),
        actions: actions.getBoundingClientRect().toJSON(),
      }
    })

    // LA VRAIE PROMESSE : la page ne défile pas sous les barres système. Elle
    // reste au pixel près.
    expect(geometry.documentHeight).toBeLessThanOrEqual(geometry.viewportHeight + 1)
    expect(geometry.shell.top).toBeGreaterThanOrEqual(0)
    // La BOÎTE de la coque, elle, tolère deux pixels (20/09/2026). Elle
    // dépassait de 1,4 px sur la machine de la CI — deux fois de suite, en
    // bloquant un déploiement — alors que le même test passe au pixel près sous
    // Windows : les métriques de police diffèrent d'un système à l'autre, et la
    // hauteur de la coque s'appuie sur des lignes de texte. Un dépassement réel
    // se compte en dizaines de pixels (une barre de 48 dp) ; il serait pris par
    // l'assertion de hauteur du document juste au-dessus, restée à un pixel.
    expect(geometry.shell.bottom).toBeLessThanOrEqual(geometry.viewportHeight + 2)
    expect(geometry.actions.bottom).toBeLessThanOrEqual(geometry.viewportHeight - 8)
    expect(geometry.actions.top).toBeGreaterThanOrEqual(geometry.rack.bottom)
    // Depuis le 14/09/2026, la grille prend la place libre : ses cases peuvent
    // être jusqu'à 15 % plus hautes que larges (game-actions.css). Ici, en
    // 390×796, la place est là : la grille doit l'avoir prise.
    const ratio = geometry.board.width / geometry.board.height
    expect(ratio).toBeGreaterThanOrEqual(7 / 8 / 1.15 - 0.01)
    expect(ratio).toBeLessThanOrEqual(7 / 8 + 0.01)
    expect(geometry.board.height).toBeGreaterThan(450)
  } finally {
    await context.close()
  }
})

test('seul le cadre de résultat natif défile pour rendre toutes les actions accessibles', async ({ browser, browserName, request }) => {
  test.skip(browserName !== 'chromium', 'Le mode natif Android utilise Chromium WebView.')
  const { first, second, matchId } = await createNormalMatch(request, 'async', 'Résultat natif')
  const finished = await request.post('/api/matches/forfeit', {
    data: { playerId: second.playerId, matchId },
  })
  expect(finished.ok()).toBe(true)
  // 440 px de haut : assez court pour que l'écran de fin déborde. À 620, il
  // tenait pile depuis que « Calcul de l'expérience… » ne reste plus affiché pour
  // une partie sans récompense (19/09/2026) ; à 540, depuis que l'écran de fin
  // a été resserré (22/10/2026). Sans débordement, le test n'éprouve plus rien.
  const { context, page } = await openGame(browser, first, matchId, { width: 390, height: 440 }, false)

  try {
    await page.evaluate(() => document.documentElement.classList.add('native-runtime'))
    const result = page.locator('.game-result-screen')
    await expect(result).toBeVisible()
    // Partie normale : « Rejouer » relance la même recherche (N3, 22/10/2026).
    await expect(page.getByRole('button', { name: 'Rejouer', exact: true })).toBeVisible()

    const before = await result.evaluate(element => {
      const node = element as HTMLElement
      return {
        viewportHeight: window.innerHeight,
        documentHeight: document.documentElement.scrollHeight,
        clientHeight: node.clientHeight,
        scrollHeight: node.scrollHeight,
        overflowY: getComputedStyle(node).overflowY,
      }
    })
    expect(before.documentHeight).toBeLessThanOrEqual(before.viewportHeight + 1)
    expect(before.overflowY).toBe('auto')
    expect(before.scrollHeight).toBeGreaterThan(before.clientHeight)

    await result.evaluate(element => {
      const node = element as HTMLElement
      node.scrollTop = node.scrollHeight
    })
    const geometry = await page.evaluate(() => {
      const resultPanel = document.querySelector<HTMLElement>('.game-result-screen')
      const home = document.querySelector<HTMLElement>('.end-game-home')
      if (!resultPanel || !home) throw new Error('Actions de résultat incomplètes')
      return {
        result: resultPanel.getBoundingClientRect().toJSON(),
        home: home.getBoundingClientRect().toJSON(),
      }
    })
    expect(geometry.home.top).toBeGreaterThanOrEqual(geometry.result.top)
    expect(geometry.home.bottom).toBeLessThanOrEqual(geometry.result.bottom + 1)

    // ── ET QUAND LE JOUEUR A AGRANDI LA POLICE DE SON TÉLÉPHONE ──
    // Le WebView Android applique le réglage d'accessibilité en multipliant la
    // taille calculée de TOUT le texte de la page : sur le téléphone du
    // propriétaire, 16 px deviennent 32. Les boîtes, elles, ne bougent pas. On
    // reproduit ici la même géométrie, faute de pouvoir régler le zoom depuis
    // Playwright. Le titre du résultat vivait dans un cadre `overflow:hidden`
    // qui le rognait : « Partie terminée » s'y lisait « Partie ».
    await page.evaluate(() => {
      const mesures = [...document.querySelectorAll<HTMLElement>('*')]
        .map(node => [node, Number.parseFloat(getComputedStyle(node).fontSize)] as const)
      for (const [node, taille] of mesures) {
        if (Number.isFinite(taille)) node.style.fontSize = `${taille * 2}px`
      }
    })
    const titreAgrandi = await page.evaluate(() => {
      const cadre = document.querySelector<HTMLElement>('.game-result-hero')
      const titre = document.querySelector<HTMLElement>('#game-result-title')
      if (!cadre || !titre) throw new Error('Titre de résultat introuvable')
      return {
        depassement: titre.getBoundingClientRect().bottom - cadre.getBoundingClientRect().bottom,
        texte: titre.textContent ?? '',
      }
    })
    expect(titreAgrandi.texte.length).toBeGreaterThan(0)
    expect(titreAgrandi.depassement).toBeLessThanOrEqual(1)
  } finally {
    await context.close()
  }
})

test('un sondage inchangé ne renvoie pas à nouveau toute la partie', async ({ request, browserName }) => {
  test.skip(browserName === 'webkit', 'Le contrat HTTP est indépendant du moteur visuel.')
  const { first, matchId } = await createNormalMatch(request, 'async', 'Sondage')
  const initial = await loadMatch(request, first.playerId, matchId)
  const unchanged = await request.get(`/api/matches/match/${encodeURIComponent(matchId)}?playerId=${encodeURIComponent(first.playerId)}&since=${encodeURIComponent(initial.updatedAt)}`)

  expect(unchanged.status()).toBe(204)
  expect(await unchanged.body()).toHaveLength(0)
})

test('l’accueil permet de reprendre chacune des trois parties illimitées', async ({ browser, request }) => {
  const { player, matches } = await createAsyncMatchesForPlayer(request, 3, 'Multi')
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await context.addInitScript(storedIdentity => {
    localStorage.setItem('motman-player-v1', JSON.stringify(storedIdentity))
    localStorage.setItem('motman-first-run-tutorial', JSON.stringify({ version: 99, completedAt: '2026-07-30T12:00:00.000Z' }))
    localStorage.setItem('motman:mot-du-createur', new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()))
  }, player)
  const page = await context.newPage()

  try {
    await page.goto('/#accueil')
    const cards = page.locator('.mm-current-match-card')
    await expect(cards).toHaveCount(3)
    await expect(page.getByLabel('3 parties en cours')).toBeVisible()

    // Le 16/09/2026, la pastille « Reprendre » débordait de sa carte : la carte
    // est une grille dont la troisième colonne valait 20 px, taillée pour
    // l'ancien chevron. Le texte s'écrivait par-dessus la bordure. Le test
    // portait sur le comportement du bouton, jamais sur sa tenue à l'écran.
    const pastille = cards.first().locator('.mm-current-match-go')
    await expect(pastille).toBeVisible()
    const carteBoite = await cards.first().boundingBox()
    const pastilleBoite = await pastille.boundingBox()
    if (!carteBoite || !pastilleBoite) throw new Error('Carte ou pastille « Reprendre » sans géométrie')
    expect(pastilleBoite.x + pastilleBoite.width).toBeLessThanOrEqual(carteBoite.x + carteBoite.width)
    expect(await pastille.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    for (const { opponent } of matches) await expect(page.getByRole('button', { name: new RegExp(opponent.displayName) })).toBeVisible()

    const chosen = matches[1]
    await page.getByRole('button', { name: new RegExp(chosen.opponent.displayName) }).click()
    await expect(page.locator('.board')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`#partie=${chosen.matchId}$`))

    // La flèche pose la question (18/09/2026) : accueil, ou abandon.
    await page.getByRole('button', { name: 'Options de sortie' }).click()
    const sortie = page.getByRole('dialog', { name: 'Quitter la partie ?' })
    await expect(sortie.getByRole('button', { name: 'Abandonner la partie' })).toBeVisible()
    await sortie.getByRole('button', { name: 'Retour à l’accueil' }).click()
    await expect(page).toHaveURL(/#accueil$/)
    await expect(page.locator('.mm-current-match-card')).toHaveCount(3)
    await expect(page.getByLabel('3 parties en cours')).toBeVisible()

    const stillActive = await request.get(`/api/matches/match/${encodeURIComponent(chosen.matchId)}?playerId=${encodeURIComponent(player.playerId)}`)
    expect(stillActive.ok()).toBe(true)
    expect((await stillActive.json() as MatchState).status).toBe('active')
  } finally {
    await context.close()
  }
})

test('un résultat illimité reste affiché jusqu’à sa validation par le joueur', async ({ browser, request }) => {
  const { player, matches } = await createAsyncMatchesForPlayer(request, 2, 'Résultat lu')
  const finishedMatch = matches[0]
  const currentMatch = matches[1]
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await context.addInitScript(storedIdentity => {
    localStorage.setItem('motman-player-v1', JSON.stringify(storedIdentity))
    localStorage.setItem('motman-first-run-tutorial', JSON.stringify({ version: 99, completedAt: '2026-07-30T12:00:00.000Z' }))
    localStorage.setItem('motman:mot-du-createur', new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()))
  }, player)
  const page = await context.newPage()

  try {
    await page.goto(`/#partie=${encodeURIComponent(currentMatch.matchId)}`)
    await expect(page.locator('.board')).toBeVisible()

    const finished = await request.post('/api/matches/forfeit', {
      data: { playerId: finishedMatch.opponent.playerId, matchId: finishedMatch.matchId },
    })
    expect(finished.ok()).toBe(true)

    // A result from another match must never interrupt the match currently
    // displayed. It is presented as soon as the player returns to the menu.
    await page.waitForTimeout(3_000)
    await expect(page).toHaveURL(new RegExp(`#partie=${currentMatch.matchId}$`))
    await expect(page.locator('.board')).toBeVisible()
    await page.getByRole('button', { name: 'Options de sortie' }).click()
    await page.getByRole('dialog', { name: 'Quitter la partie ?' }).getByRole('button', { name: 'Retour à l’accueil' }).click()

    await expect(page.locator('.game-result-screen')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Victoire !' })).toBeVisible()

    await page.reload()
    await expect(page.locator('.game-result-screen')).toBeVisible()
    await expect(page.getByRole('button', { name: /Retour à l’accueil/ })).toBeVisible()

    await page.getByRole('button', { name: /Retour à l’accueil/ }).click()
    await expect(page).toHaveURL(/#accueil$/)
    await expect(page.locator('.game-result-screen')).toBeHidden()

    await page.reload()
    await expect(page.locator('.game-result-screen')).toBeHidden()
    await expect(page.getByRole('heading', { name: 'Partie', exact: true })).toBeVisible()
    await expect(page.locator('.mm-current-match-card')).toHaveCount(1)
  } finally {
    await context.close()
  }
})

test('deux téléphones conservent la même lettre après validation', async ({ browser, request }) => {
  const { first, second, matchId } = await createNormalMatch(request, 'realtime', 'Synchro')
  let initial = await loadMatch(request, first.playerId, matchId)
  if (initial.currentPlayerId !== first.playerId) {
    // Opponent racks are deliberately redacted. Compute the move from the
    // active player's own authoritative view.
    initial = await loadMatch(request, second.playerId, matchId)
  }
  const placement = playablePlacements(initial)[0]
  expect(placement).toBeTruthy()

  const [playerOne, playerTwo] = await Promise.all([
    openGame(browser, first, matchId, { width: 390, height: 844 }),
    openGame(browser, second, matchId, { width: 393, height: 852 }),
  ])
  try {
    const activePlayer = initial.currentPlayerId === first.playerId ? playerOne : playerTwo
    await expect(activePlayer.page.locator('.turn-ready-flash')).toBeVisible()
    await expect(activePlayer.page.locator('.turn-ready-flash')).toBeHidden()
    await activePlayer.page.getByRole('button', { name: `Lettre ${placement.letter}` }).first().click({ force: true })
    await activePlayer.page.locator(`[data-cell="${placement.cellIndex}"]`).click({ force: true })
    await activePlayer.page.getByRole('button', { name: 'Valider' }).click({ force: true })

    const confirmedOne = playerOne.page.locator(`[data-cell="${placement.cellIndex}"][data-confirmed="true"]`)
    const confirmedTwo = playerTwo.page.locator(`[data-cell="${placement.cellIndex}"][data-confirmed="true"]`)
    await expect(confirmedOne).toBeVisible()
    await expect(confirmedTwo).toBeVisible()
    await expect(confirmedOne).toContainText(placement.letter)
    await expect(confirmedTwo).toContainText(placement.letter)

    const synchronized = await loadMatch(request, second.playerId, matchId)
    expect(synchronized.board[placement.cellIndex]?.letter).toBe(placement.letter)
    // On WebKit, the deliberately shortened test clock can already have moved
    // to the following timeout while both phones animate the confirmation.
    // The durable board cell is the synchronization contract under test.
  } finally {
    await playerOne.context.close()
    await playerTwo.context.close()
  }
})

test('les réponses à 2 s, 1 s et 0 s sont acceptées, sans double validation', async ({ request, browserName }) => {
  test.skip(browserName === 'webkit', 'La frontière temporelle est une règle serveur indépendante du moteur visuel.')
  const { first, matchId } = await createNormalMatch(request, 'realtime', 'Limite')
  let match = await loadMatch(request, first.playerId, matchId)

  for (const remainingSeconds of [2, 1, 0]) {
    const turn = match
    const placement = playablePlacements(turn)[0]
    expect(placement).toBeTruthy()
    const target = new Date(turn.turnEndsAt).getTime() - remainingSeconds * 1_000 + (remainingSeconds === 0 ? 250 : 0)
    const wait = target - Date.now()
    if (wait > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, wait))

    const accepted = await submitTurn(request, turn, [placement])
    expect(accepted.result.correct).toContain(placement.cellIndex)
    match = accepted.match

    if (remainingSeconds === 0) {
      const duplicate = await request.post('/api/matches/turn', {
        data: { playerId: turn.currentPlayerId, matchId, turnNumber: turn.turnNumber, placements: [placement], automatic: false },
      })
      expect(duplicate.ok()).toBe(true)
      const duplicatePayload = await duplicate.json() as { match: MatchState; result: NonNullable<MatchState['lastTurn']> }
      expect(duplicatePayload.result.id).toBe(accepted.result.id)
      expect(duplicatePayload.match.scores).toEqual(accepted.match.scores)
    }
  }
})

test('une validation automatique vide ne peut pas passer un nouveau tour avant 00:00', async ({ request, browserName }) => {
  test.skip(browserName === 'webkit', 'La protection du tour est une règle serveur indépendante du moteur visuel.')
  const { first, matchId } = await createNormalMatch(request, 'realtime', 'Auto tôt')
  const match = await loadMatch(request, first.playerId, matchId)

  // La grille s'ouvre d'abord sur sa fenêtre de lecture. Depuis le 23/11/2026, le
  // joueur au trait peut y jouer (`jouableEnLecture`, src/gameRules.ts) : une
  // validation AUTOMATIQUE vide y est donc refusée par la même garde que pendant
  // le tour. Et ce n'est pas un geste : elle ne coupe pas la lecture.
  const pendantLaLecture = await request.post('/api/matches/turn', {
    data: { playerId: match.currentPlayerId, matchId, turnNumber: match.turnNumber, placements: [], automatic: true },
  })
  expect(pendantLaLecture.status()).toBe(409)
  const refusLecture = await pendantLaLecture.json() as { code: string; match: MatchState }
  expect(refusLecture.code).toBe('TURN_STILL_ACTIVE')
  expect(refusLecture.match.turnNumber).toBe(match.turnNumber)
  expect(refusLecture.match.turnStartedAt).toBe(match.turnStartedAt)

  // Le tour commence ; la garde visée ici est celle du tour EN COURS.
  await new Promise(resolve => setTimeout(resolve, Math.max(0, new Date(match.turnStartedAt).getTime() - Date.now()) + 200))

  // Cinq secondes sans rien envoyer : le serveur de test ferme la connexion gardée
  // ouverte, d'où `read ECONNRESET` (1 fois sur 3 le 23/11/2026), comme `submitTurn`.
  const response = await request.post('/api/matches/turn', {
    data: {
      playerId: match.currentPlayerId,
      matchId,
      turnNumber: match.turnNumber,
      placements: [],
      automatic: true,
    },
    maxRetries: 2,
  })
  expect(response.status()).toBe(409)
  const payload = await response.json() as { code: string; match: MatchState }
  expect(payload.code).toBe('TURN_STILL_ACTIVE')
  expect(payload.match.turnNumber).toBe(match.turnNumber)
  expect(payload.match.currentPlayerId).toBe(match.currentPlayerId)
  expect(payload.match.inactivity[match.currentPlayerId]).toBe(0)
})

test('une validation automatique mobile retardée conserve les lettres posées', async ({ request, browserName }) => {
  test.skip(browserName === 'webkit', 'La marge réseau est une règle serveur indépendante du moteur visuel.')
  const { first, matchId } = await createNormalMatch(request, 'realtime', 'Auto retardé')
  const match = await loadMatch(request, first.playerId, matchId)
  const placement = playablePlacements(match)[0]
  expect(placement).toBeTruthy()

  // The manual grace in this test server is 1.2 s. Simulate a sleeping mobile
  // radio that delivers the automatic 00:00 payload later than that, while
  // still inside the dedicated 4 s automatic-validation window.
  const wait = new Date(match.turnEndsAt).getTime() + 1_800 - Date.now()
  if (wait > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, wait))

  const accepted = await submitTurn(request, match, [placement], true)
  expect(accepted.result.correct).toContain(placement.cellIndex)
  expect(accepted.result.inactivityCount).toBe(0)
  expect(accepted.match.board[placement.cellIndex]?.letter).toBe(placement.letter)
})

// LE SERVEUR DE TEST JOUE AVEC LES RÈGLES DE MATCH-API (22/10/2026, K1). Il
// les recopiait, et deux de ses écarts se voyaient d'ici : une lettre accentuée
// était refusée (la production retire l'accent), et une quatrième partie
// illimitée aussi (la production n'a aucun plafond). Il importe désormais les
// fonctions de la production (server/match/regles.ts) ; ces deux tests le
// vérifient par le vrai chemin HTTP, src/serveurDeTestRegles.test.ts par le code.
test('une lettre envoyée avec son accent est jouée sans lui, comme en production', async ({ request, browserName }) => {
  test.skip(browserName === 'webkit', 'Règle serveur, indépendante du moteur visuel.')
  const accents: Record<string, string> = { A: 'à', E: 'é', I: 'î', O: 'ô', U: 'ù', C: 'ç' }
  const { first, matchId } = await createNormalMatch(request, 'realtime', 'Accents')
  let match = await loadMatch(request, first.playerId, matchId)
  // Le chevalet est tiré au hasard : on passe jusqu'à en voir un qui porte une
  // voyelle ou un C. Huit chevalets de cinq lettres sans aucune, ce serait
  // une fixture qui a changé, pas de la malchance.
  for (let tour = 0; tour < 8; tour += 1) {
    const placement = playablePlacements(match).find(candidate => accents[candidate.letter])
    if (placement) {
      const joue = await submitTurn(request, match, [{ cellIndex: placement.cellIndex, letter: accents[placement.letter] }])
      expect(joue.result.correct).toContain(placement.cellIndex)
      expect(joue.match.board[String(placement.cellIndex)]?.letter).toBe(placement.letter)
      return
    }
    match = (await submitTurn(request, match, [])).match
  }
  throw new Error('Aucune voyelle ni C en huit chevalets : la fixture a-t-elle changé ?')
})

test('une quatrième partie illimitée se trouve, comme en production', async ({ request, browserName }) => {
  test.skip(browserName === 'webkit', 'Règle serveur, indépendante du moteur visuel.')
  const { matches } = await createAsyncMatchesForPlayer(request, 4, 'Quatre')
  expect(new Set(matches.map(item => item.matchId)).size).toBe(4)
})

// LES LETTRES POSÉES, AU FIL DU TOUR (16/10/2026). Partie classée du
// propriétaire : son envoi de 00:00 ne lui est jamais parvenu, il a perdu
// toutes ses lettres, plus une absence. Le brouillon reçu pendant le tour les
// sauve (match-api/matchDrafts.ts, même règle sur ce serveur de test).
test('sans envoi de fin de tour, le serveur joue les lettres reçues au fil du tour', async ({ request, browserName }) => {
  test.skip(browserName === 'webkit', 'Règle serveur, indépendante du moteur visuel.')
  test.setTimeout(90_000)
  const { first, matchId } = await createNormalMatch(request, 'realtime', 'Brouillon')
  const match = await loadMatch(request, first.playerId, matchId)
  const placement = playablePlacements(match)[0]
  expect(placement).toBeTruthy()
  const depart = new Date(match.turnStartedAt).getTime() + 10 - Date.now()
  if (depart > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, depart))

  // Une relance, comme `loadMatch` : après la longue attente de la fenêtre de
  // lecture, la connexion gardée ouverte peut être coupée (ECONNRESET, vu le 16/10).
  const brouillon = async (version: number, placements = [placement]) => {
    const envoi = () => request.post('/api/matches/draft', {
      data: { playerId: match.currentPlayerId, matchId, turnNumber: match.turnNumber, placements, version },
    })
    try { return await envoi() } catch { return envoi() }
  }
  expect(await (await brouillon(2)).json()).toEqual({ ok: true })
  // Un brouillon plus ancien, arrivé après, ne remplace pas le plus récent.
  // La réponse n'en dit rien — `{ ok: true }`, comme en production, où
  // `server_save_match_draft` l'ignore en silence (22/10/2026, K1 : le serveur
  // de test répondait `{ ok: false }`). Il part donc VIDE : s'il remplaçait le
  // bon, le tour se clorait sans lettre, et les vérifications plus bas tomberaient.
  expect(await (await brouillon(1, [])).json()).toEqual({ ok: true })

  // Rien n'arrive à 00:00. Passé la marge de l'envoi automatique (4 s sur ce
  // serveur), la première relecture clôt le tour — avec les lettres.
  const attente = new Date(match.turnEndsAt).getTime() + 4_300 - Date.now()
  if (attente > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, attente))
  const apres = await loadMatch(request, first.playerId, matchId)
  expect(apres.lastTurn?.playerId).toBe(match.currentPlayerId)
  expect(apres.lastTurn?.correct).toContain(placement.cellIndex)
  expect(apres.board[String(placement.cellIndex)]?.letter).toBe(placement.letter)
  expect(apres.inactivity[match.currentPlayerId] ?? 0).toBe(0)
  // Le tour passé, plus aucun brouillon n'est reçu pour lui.
  expect(await (await brouillon(3)).json()).toEqual({ ok: false })
})

test('à l’écran, une lettre posée survit à un envoi de fin de tour bloqué en route', async ({ browser, request }) => {
  test.setTimeout(120_000)
  // Temps limité, comme la classée du 16/10 — le brouillon n'existe qu'en limité.
  // Un tour de 20 s : de quoi poser une lettre, sans attendre la minute.
  const { first, second, matchId } = await createNormalMatch(request, 'realtime', 'Brouillon écran', 20_000)
  const initial = await loadMatch(request, first.playerId, matchId)
  const actor = initial.currentPlayerId === first.playerId ? second : first
  const { context, page } = await openGame(browser, actor, matchId, { width: 390, height: 844 })
  try {
    // Tout envoi de coup reste coincé en route, comme l'appel bloqué sur Starlink.
    await page.route('**/api/matches/turn', route => route.abort('failed'))
    // L'adversaire passe : la main revient à l'observé, sur un tour neuf qui
    // commence sous ses yeux (l'éclair « À toi » en est le signal).
    await submitTurn(request, initial, [], false)
    const aJouer = await loadMatch(request, actor.playerId, matchId)
    expect(aJouer.currentPlayerId).toBe(actor.playerId)
    const placement = playablePlacements(aJouer)[0]
    expect(placement).toBeTruthy()
    const lettre = page.getByRole('button', { name: `Lettre ${placement.letter}` }).first()
    await attendreTourJouable(page, lettre)
    await lettre.click({ force: true })
    const caseVisee = page.locator(`[data-cell="${placement.cellIndex}"]`)
    await caseVisee.click({ force: true })
    await expect(caseVisee).toContainText(placement.letter)

    // Ni « Valider » ni l'envoi de 00:00 ne passent : le serveur clôt le tour seul.
    await expect.poll(async () => (await loadMatch(request, actor.playerId, matchId)).lastTurn?.turnNumber, { timeout: 60_000 }).toBe(aJouer.turnNumber)
    const apres = await loadMatch(request, actor.playerId, matchId)
    expect(apres.lastTurn?.playerId).toBe(actor.playerId)
    expect(apres.board[String(placement.cellIndex)]?.letter).toBe(placement.letter)
    // Pas un tour manqué : aucune absence, pas de « Tu es toujours là ? ».
    expect(apres.inactivity[actor.playerId] ?? 0).toBe(0)
  } finally {
    await context.close()
  }
})

// Demande du propriétaire, 02/11/2026 : voir les lettres de l'autre arriver pendant
// qu'il les pose. Deux vrais écrans : l'un pose, reprend et valide, l'autre regarde.
test('pendant le tour de l’autre, ses lettres arrivent sous tes yeux, avant qu’il valide', async ({ browser, request }) => {
  test.setTimeout(120_000)
  const { first, second, matchId } = await createNormalMatch(request, 'realtime', 'En direct', 40_000)
  const initial = await loadMatch(request, first.playerId, matchId)
  const spectateur = initial.currentPlayerId === first.playerId ? first : second
  const joueur = spectateur === first ? second : first
  const deJoueur = await openGame(browser, joueur, matchId, { width: 390, height: 844 })
  const deSpectateur = await openGame(browser, spectateur, matchId, { width: 390, height: 844 })
  try {
    // Le spectateur passe : c'est au joueur de poser, sous les yeux de l'autre.
    await submitTurn(request, initial, [], false)
    const aJouer = await loadMatch(request, joueur.playerId, matchId)
    expect(aJouer.currentPlayerId).toBe(joueur.playerId)
    const placement = playablePlacements(aJouer)[0]
    expect(placement).toBeTruthy()
    const lettre = deJoueur.page.getByRole('button', { name: `Lettre ${placement.letter}` }).first()
    await attendreTourJouable(deJoueur.page, lettre)
    await lettre.click({ force: true })
    const caseVisee = deJoueur.page.locator(`[data-cell="${placement.cellIndex}"]`)
    await caseVisee.click({ force: true })
    await expect(caseVisee).toContainText(placement.letter)

    const enDirect = deSpectateur.page.locator('.confirmed-board-letter.en-direct-effect')
    await expect(enDirect).toHaveText(placement.letter, { timeout: 10_000 })
    await expect(deSpectateur.page.locator(`[data-cell="${placement.cellIndex}"]`)).toHaveAttribute('data-confirmed', 'false')

    // Il la reprend : elle repart aussi de chez l'autre.
    await caseVisee.click({ force: true })
    await expect(enDirect).toHaveCount(0, { timeout: 10_000 })

    // Il la repose et valide : elle devient une lettre ordinaire, sans doublon.
    await lettre.click({ force: true })
    await caseVisee.click({ force: true })
    await expect(enDirect).toHaveText(placement.letter, { timeout: 10_000 })
    await deJoueur.page.getByRole('button', { name: 'Valider' }).click({ force: true })
    await expect(deSpectateur.page.locator(`[data-cell="${placement.cellIndex}"]`)).toHaveAttribute('data-confirmed', 'true', { timeout: 15_000 })
    await expect(enDirect).toHaveCount(0)
  } finally {
    await deJoueur.context.close()
    await deSpectateur.context.close()
  }
})

// Vu par le propriétaire au défi, 05/11/2026 : les lettres de l'autre apparaissaient
// par groupes. Le test du dessus ne pouvait pas le voir : il n'en pose qu'une.
test('les lettres de l’autre apparaissent une à une, même quand elles arrivent ensemble', async ({ browser, request }) => {
  test.setTimeout(120_000)
  const { first, second, matchId } = await createNormalMatch(request, 'realtime', 'Une a une', 40_000)
  const initial = await loadMatch(request, first.playerId, matchId)
  const spectateur = initial.currentPlayerId === first.playerId ? first : second
  const joueur = spectateur === first ? second : first
  const deJoueur = await openGame(browser, joueur, matchId, { width: 390, height: 844 })
  const deSpectateur = await openGame(browser, spectateur, matchId, { width: 390, height: 844 })
  try {
    await submitTurn(request, initial, [], false)
    const aJouer = await loadMatch(request, joueur.playerId, matchId)
    const coups = playablePlacements(aJouer).slice(0, 3)
    expect(coups.length, 'il faut plusieurs lettres justes au chevalet').toBeGreaterThan(1)
    // À chaque image : combien de lettres de l'autre à l'écran.
    await deSpectateur.page.evaluate(() => {
      const fenetre = window as unknown as { arrivees: Array<{ t: number; plus: number }> }
      fenetre.arrivees = []
      let avant = 0
      const regarde = () => {
        const maintenant = document.querySelectorAll('.confirmed-board-letter.en-direct-effect').length
        if (maintenant !== avant) fenetre.arrivees.push({ t: performance.now(), plus: maintenant - avant })
        avant = maintenant
        requestAnimationFrame(regarde)
      }
      regarde()
    })
    await attendreTourJouable(deJoueur.page, deJoueur.page.getByRole('button', { name: `Lettre ${coups[0].letter}` }).first())
    // Assez vite pour qu'elles partent ensemble : un brouillon attend 700 ms sans nouvelle lettre.
    for (const coup of coups) {
      await deJoueur.page.getByRole('button', { name: `Lettre ${coup.letter}` }).first().click({ force: true })
      await deJoueur.page.locator(`[data-cell="${coup.cellIndex}"]`).click({ force: true })
    }
    const enDirect = deSpectateur.page.locator('.confirmed-board-letter.en-direct-effect')
    await expect(enDirect).toHaveCount(coups.length, { timeout: 15_000 })

    const lettres = (await deSpectateur.page.evaluate(() => (window as unknown as { arrivees: Array<{ t: number; plus: number }> }).arrivees)).filter(vue => vue.plus > 0)
    expect(lettres.map(vue => vue.plus), 'une seule lettre à la fois').toEqual(coups.map(() => 1))
    lettres.slice(1).forEach((vue, rang) => expect(vue.t - lettres[rang].t, 'assez d’écart pour que l’œil suive').toBeGreaterThanOrEqual(150))
  } finally {
    await deJoueur.context.close()
    await deSpectateur.context.close()
  }
})

// Règle du propriétaire du 18/09/2026 (src/gameRules.ts) : plus de trois tours
// manqués. En illimité, un tour de 24 h laissé passer est un abandon ; en
// limité, c'est « Tu es toujours là ? » (30 s) qui tranche, jamais le compte.
test('en temps illimité, un tour manqué fait perdre par abandon ; en limité, jamais au compte', async ({ request, browserName }) => {
  test.skip(browserName === 'webkit', 'La règle d’inactivité est couverte une fois au niveau serveur.')
  test.setTimeout(90_000)

  const illimite = await createNormalMatch(request, 'async', 'Abs IL')
  let partie = await loadMatch(request, illimite.first.playerId, illimite.matchId)
  const absentIllimite = partie.currentPlayerId
  let attente = new Date(partie.turnEndsAt).getTime() + 25 - Date.now()
  if (attente > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, attente))
  partie = (await submitTurn(request, partie, [], true)).match
  expect(partie.status).toBe('finished')
  expect(partie.finishReason).toBe('timeout')
  expect(partie.winnerId).not.toBe(absentIllimite)

  const limite = await createNormalMatch(request, 'realtime', 'Abs RT')
  partie = await loadMatch(request, limite.first.playerId, limite.matchId)
  const absentLimite = partie.currentPlayerId
  attente = new Date(partie.turnEndsAt).getTime() + 25 - Date.now()
  if (attente > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, attente))
  partie = (await submitTurn(request, partie, [], true)).match
  expect(partie.inactivity[absentLimite]).toBe(1)
  expect(partie.status).toBe('active')
})

test('une grille complète atteint l’écran final', async ({ browser, request }) => {
  // Quarante tours joués par l'API, plus la fenêtre de lecture du premier tour :
  // seul, ce test prend 21 s, mais il a dépassé les 60 s réglementaires deux
  // fois sur trois passages de la suite complète, machine chargée. `slow()`
  // triple le délai plutôt que de raccourcir la fenêtre, qui doit rester
  // observable pour le test qui la vise.
  test.slow()
  const { first, matchId } = await createNormalMatch(request, 'realtime', 'Complète')
  let match = await loadMatch(request, first.playerId, matchId)

  let sawFinalSprint = false
  for (let turn = 0; turn < 40 && match.status === 'active'; turn += 1) {
    const placements = playablePlacements(match)
    expect(placements.length).toBeGreaterThan(0)
    const solution = solutionFor(match.gridId)
    const remainingBefore = [...solution.keys()].filter(index => !match.board[index]).length
    const submitted = remainingBefore <= 6 ? placements.slice(0, 1) : placements
    match = (await submitTurn(request, match, submitted)).match

    // Le chevalet du sprint final est TIRÉ AU HASARD parmi les lettres qui
    // restent (audit du 12/11/2026, n° 1). Il prenait les cinq premières dans
    // l'ordre des cases, et ce test le vérifiait : c'était la faille, qui
    // donnait la réponse de chaque case vide. On vérifie maintenant la taille,
    // et qu'il ne contient rien qui ne manque plus.
    const remaining = [...solution.entries()]
      .filter(([index]) => !match.board[index])
      .map(([, letter]) => letter)
    if (match.status === 'active' && remaining.length > 0 && remaining.length <= 10) {
      sawFinalSprint = true
      for (const playerId of match.playerIds) {
        const rack = [...(match.racks[playerId] ?? [])]
        expect(rack).toHaveLength(Math.min(5, remaining.length))
        const reserve = [...remaining]
        for (const letter of rack) {
          expect(reserve).toContain(letter)
          reserve.splice(reserve.indexOf(letter), 1)
        }
      }
    }
  }

  expect(sawFinalSprint).toBe(true)
  expect(match.status).toBe('finished')
  expect(match.finishReason).toBe('completed')
  const result = await openGame(browser, first, matchId, { width: 390, height: 844 }, false)
  try {
    // The authoritative match is already finished, but the last turn still
    // has to be shown letter by letter before the result panel replaces the
    // board. This is especially important when a bot completes the grid.
    await expect(result.page.locator('.board-wrap')).toBeVisible()
    await expect(result.page.locator('.game-result-screen')).toBeHidden()
    await expect(result.page.locator('.game-result-screen')).toBeVisible()
    await expect(result.page.getByRole('button', { name: 'Rejouer', exact: true })).toBeVisible()
    await expect(result.page.getByRole('button', { name: /Retour à l’accueil/ })).toBeVisible()
  } finally {
    await result.context.close()
  }
})

test('au doigt, la lettre portée reste au-dessus du même doigt, même quand un autre touche l’écran', async ({ browser, browserName, request }) => {
  test.skip(browserName !== 'chromium', 'Les contacts tactiles multiples passent par le protocole de Chromium.')
  const { first, second, matchId } = await createNormalMatch(request, 'async', 'Deux doigts')
  const initial = await loadMatch(request, first.playerId, matchId)
  const placement = playablePlacements(initial)[0]
  expect(placement).toBeTruthy()
  const actor = initial.currentPlayerId === first.playerId ? first : second
  const { context, page } = await openGame(browser, actor, matchId, { width: 390, height: 844 })
  try {
    const lettres = page.locator('.rack-letter:not([disabled])')
    await attendreTourJouable(page, lettres.first())
    await expect(lettres.nth(1)).toBeVisible()
    const prise = (await lettres.nth(0).boundingBox())!
    const autre = (await lettres.nth(1).boundingBox())!
    const cdp = await context.newCDPSession(page)
    const doigt = { x: Math.round(prise.x + prise.width / 2), y: Math.round(prise.y + prise.height / 2), id: 1 }
    const pouce = { x: Math.round(autre.x + autre.width / 2), y: Math.round(autre.y + autre.height / 2), id: 2 }
    const toucher = (type: string, touchPoints: Array<typeof doigt>) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    // Le centre du fantôme, là où il est dessiné — pas là où React l'a créé.
    const fantome = () => page.evaluate(() => {
      const boite = document.querySelector('.drag-ghost')?.getBoundingClientRect()
      return boite ? { x: Math.round(boite.x + boite.width / 2), y: Math.round(boite.y + boite.height / 2) } : null
    })
    const auDessusDuDoigt = async (x: number, y: number) => {
      // Tolérance de quelques pixels : le fantôme s'incline en suivant le geste.
      await expect.poll(async () => {
        const centre = await fantome()
        return centre !== null && Math.abs(centre.x - x) <= 8 && Math.abs(centre.y - (y - 34)) <= 8
      }).toBe(true)
    }

    // Poser le doigt ne prend rien encore : la lettre ne se soulève qu'au-delà de
    // 8 px de glisser (U3, 22/10/2026). Un simple toucher reste un toucher.
    await toucher('touchStart', [doigt])
    await page.waitForTimeout(100)
    expect(await fantome()).toBeNull()

    // Le doigt glisse vers le plateau.
    const plateau = (await page.locator('.board').boundingBox())!
    const suite = { ...doigt, y: Math.round(plateau.y + plateau.height / 2) }
    await toucher('touchMove', [suite])
    await auDessusDuDoigt(suite.x, suite.y)

    // Un pouce se pose sur une autre lettre et bouge : la lettre portée ne
    // doit ni sauter vers lui, ni changer de main.
    await toucher('touchStart', [suite, pouce])
    await toucher('touchMove', [suite, { ...pouce, x: pouce.x + 30, y: pouce.y - 60 }])
    await page.waitForTimeout(100)
    await auDessusDuDoigt(suite.x, suite.y)
    // `touchEnd` nomme les contacts qui se lèvent : d'abord le pouce, puis le doigt.
    await toucher('touchEnd', [{ ...pouce, x: pouce.x + 30, y: pouce.y - 60 }])
    await auDessusDuDoigt(suite.x, suite.y)

    await toucher('touchEnd', [suite])
    await expect(page.locator('.drag-ghost')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('page défilée (iPhone, site), la lettre portée reste sous le pointeur', async ({ browser, request }) => {
  // L'écran de partie gardait la transformation de son animation d'entrée : il
  // devenait le repère des éléments « fixed », et la lettre se décalait d'autant
  // que la page avait défilé (retour du 14/09/2026, Safari sur iPhone).
  //
  // RELANCÉ À LA MAIN EN CI LE 29/09/2026 (WebKit, « Element is not attached to
  // the DOM » sur le défilement). La trace ne montre pas un chevalet redessiné :
  // la page n'a plus peint une image ni lancé une requête pendant 19 s, puis
  // WebKit l'a fermée, deux secondes après la fin du tour. Aucun test ne tient
  // face à ça. Deux durcissements quand même, sans rien retirer à ce qui est
  // vérifié :
  //
  //   • UN TOUR DE DEUX MINUTES (`turnMs`). En illimité, un tour expiré est un
  //     abandon : le chevalet disparaît, et tout ce qui suit échoue. À vingt
  //     secondes, un Vite démarré à froid n'en laissait que sept une fois
  //     l'éclair passé (mesuré le 29/09). Rien ici ne dépend de la durée du tour.
  //   • LE DÉFILEMENT DANS LA PAGE, EN UN SEUL GESTE. `locator.scrollIntoViewIfNeeded`
  //     fige d'abord l'élément, puis attend qu'il reste immobile deux images de
  //     suite : un chevalet redessiné entre-temps donnerait la même erreur, et
  //     une page qui ne peint plus la bloque (les 19 s du CI se sont passées
  //     là). Ici la lettre est cherchée et amenée à l'écran dans la même tâche,
  //     sans attendre d'image. Le reste du geste vise des COORDONNÉES, qu'un
  //     chevalet redessiné au même endroit ne change pas.
  const TOUR_CONFORTABLE_MS = 120_000
  const { first, second, matchId } = await createNormalMatch(request, 'async', 'Page defilee', TOUR_CONFORTABLE_MS)
  const initial = await loadMatch(request, first.playerId, matchId)
  const actor = initial.currentPlayerId === first.playerId ? first : second
  const { context, page } = await openGame(browser, actor, matchId, { width: 375, height: 560 })
  try {
    const lettre = page.locator('.rack-letter:not([disabled])').first()
    await attendreTourJouable(page, lettre)
    const defilement = await page.evaluate(() => {
      const premiere = document.querySelector('.rack-letter:not([disabled])')
      if (!premiere) return null
      premiere.scrollIntoView({ block: 'center' })
      return window.scrollY
    })
    expect(defilement, 'aucune lettre jouable à amener à l’écran').not.toBeNull()
    expect(defilement).toBeGreaterThan(40)
    const prise = (await lettre.boundingBox())!
    await page.mouse.move(prise.x + prise.width / 2, prise.y + prise.height / 2)
    await page.mouse.down()
    // La lettre est bien PRISE : sans ce repère, un échec ne dirait pas si la
    // prise a manqué ou si la lettre portée s'est décalée. Elle ne se soulève
    // qu'au-delà de 8 px de glisser (U3, 22/10/2026).
    await page.mouse.move(prise.x + prise.width / 2, prise.y + prise.height / 2 - 14, { steps: 2 })
    await expect(page.locator('.drag-ghost')).toBeVisible()
    const plateau = (await page.locator('.board').boundingBox())!
    const cible = { x: Math.round(plateau.x + plateau.width * 0.6), y: Math.round(Math.max(plateau.y, 0) + 60) }
    await page.mouse.move(cible.x, cible.y, { steps: 6 })
    await expect.poll(() => page.evaluate(() => {
      const boite = document.querySelector('.drag-ghost')?.getBoundingClientRect()
      return boite ? { x: Math.round(boite.x + boite.width / 2), y: Math.round(boite.y + boite.height / 2) } : null
    }).then(centre => centre !== null && Math.abs(centre.x - cible.x) <= 8 && Math.abs(centre.y - cible.y) <= 8)).toBe(true)
    await page.mouse.up()
  } finally {
    await context.close()
  }
})

test('tablette en portrait : la page s’agrandit, tient dans l’écran, et la lettre tombe au doigt', async ({ browser, browserName, request }) => {
  test.skip(browserName !== 'chromium', 'La balise viewport et les contacts tactiles passent par l’émulation mobile de Chromium.')
  // Mode tablette (tabletViewport.ts), pour l'EHPAD : Galaxy Tab 800×1280.
  const { first, second, matchId } = await createNormalMatch(request, 'async', 'Tablette')
  const initial = await loadMatch(request, first.playerId, matchId)
  const actor = initial.currentPlayerId === first.playerId ? first : second
  const placement = playablePlacements(initial)[0]
  const context = await browser.newContext({ viewport: { width: 800, height: 1232 }, screen: { width: 800, height: 1280 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })
  await context.addInitScript(storedIdentity => {
    localStorage.setItem('motman-player-v1', JSON.stringify(storedIdentity))
    localStorage.setItem('motman-first-run-tutorial', JSON.stringify({ version: 99, completedAt: '2026-07-30T12:00:00.000Z' }))
    localStorage.setItem('motman:mot-du-createur', new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()))
  }, actor)
  const page = await context.newPage()
  try {
    await page.goto(`/#partie=${encodeURIComponent(matchId)}`)
    await expect(page.locator('.board')).toBeVisible()
    const lettre = page.locator(`.rack-letter[data-rack-letter="${placement.letter}"]:not([disabled])`).first()
    await attendreTourJouable(page, lettre)
    const mise = await page.evaluate(() => ({
      classe: document.documentElement.classList.contains('is-tablet'),
      largeur: innerWidth,
      defilement: document.documentElement.scrollHeight - innerHeight,
    }))
    expect(mise).toEqual({ classe: true, largeur: 587, defilement: 0 })
    // La grille prend la largeur d'un grand téléphone et plus (370 px en 390).
    expect((await page.locator('.board').boundingBox())!.width).toBeGreaterThan(420)

    const cdp = await context.newCDPSession(page)
    const toucher = (type: string, x: number, y: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }] })
    const prise = (await lettre.boundingBox())!
    const cellule = (await page.locator(`[data-cell="${placement.cellIndex}"]`).boundingBox())!
    const doigt = { x: cellule.x + cellule.width / 2, y: cellule.y + cellule.height / 2 + 34 }
    await toucher('touchStart', prise.x + prise.width / 2, prise.y + prise.height / 2)
    for (let pas = 1; pas <= 6; pas += 1) await toucher('touchMove', prise.x + (doigt.x - prise.x) * pas / 6, prise.y + (doigt.y - prise.y) * pas / 6)
    // Le fantôme suit le doigt une fois par image : on attend qu'il ait rejoint le point visé.
    await expect.poll(async () => {
      const fantome = await page.locator('.drag-ghost').boundingBox()
      return fantome !== null
        && Math.abs(fantome.x + fantome.width / 2 - doigt.x) <= 10
        && Math.abs(fantome.y + fantome.height / 2 - (doigt.y - 34)) <= 10
    }).toBe(true)
    await toucher('touchEnd', doigt.x, doigt.y)
    await expect(page.locator(`[data-cell="${placement.cellIndex}"]`)).toContainText(placement.letter)
  } finally {
    await context.close()
  }
})

test('ordinateur portable : la partie tient dans l’écran, grille à gauche, lettre posée à la souris', async ({ browser, request }) => {
  // game-desktop.css : sur 1366×657, chevalet et boutons étaient sous la ligne de flottaison.
  const { first, second, matchId } = await createNormalMatch(request, 'async', 'Portable')
  const initial = await loadMatch(request, first.playerId, matchId)
  const actor = initial.currentPlayerId === first.playerId ? first : second
  const placement = playablePlacements(initial)[0]
  const { context, page } = await openGame(browser, actor, matchId, { width: 1366, height: 657 })
  try {
    const lettre = page.locator(`.rack-letter[data-rack-letter="${placement.letter}"]:not([disabled])`).first()
    await attendreTourJouable(page, lettre)

    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0)
    const plateau = (await page.locator('.board').boundingBox())!
    const chevalet = (await page.locator('.rack-area').boundingBox())!
    const valider = (await page.locator('.turn-actions').boundingBox())!
    expect(plateau.height).toBeGreaterThan(420)
    expect(chevalet.x).toBeGreaterThan(plateau.x + plateau.width)
    expect(valider.y + valider.height).toBeLessThanOrEqual(657)

    const cible = page.locator(`[data-cell="${placement.cellIndex}"]`)
    const prise = (await lettre.boundingBox())!
    const cellule = (await cible.boundingBox())!
    await page.mouse.move(prise.x + prise.width / 2, prise.y + prise.height / 2)
    await page.mouse.down()
    // Deux repères avant le lâcher : la lettre est bien PRISE, puis la case est
    // bien VISÉE. Sans eux, un échec ne dit pas laquelle des trois étapes —
    // prise, visée, pose — a manqué, et c'est ce qui a coûté les deux relances.
    // La lettre ne se soulève qu'au-delà de 8 px de glisser (U3, 22/10/2026).
    await page.mouse.move(prise.x + prise.width / 2, prise.y + prise.height / 2 - 14, { steps: 2 })
    await expect(page.locator('.drag-ghost')).toBeVisible()
    await page.mouse.move(cellule.x + cellule.width / 2, cellule.y + cellule.height / 2, { steps: 10 })
    await expect(cible).toHaveClass(/drop-target/)
    await page.mouse.up()
    await expect(cible).toContainText(placement.letter)
  } finally {
    await context.close()
  }
})

/** L'absent laisse filer son tour, l'adversaire passe le sien : c'est de nouveau à l'absent. */
async function tourManquePuisRetour(request: APIRequestContext, label: string) {
  const { first, second, matchId } = await createNormalMatch(request, 'realtime', label)
  let match = await loadMatch(request, first.playerId, matchId)
  const absent = match.currentPlayerId === first.playerId ? first : second
  const attente = new Date(match.turnEndsAt).getTime() + 25 - Date.now()
  if (attente > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, attente))
  match = (await submitTurn(request, match, [], true)).match
  expect(match.inactivity[absent.playerId]).toBe(1)
  match = (await submitTurn(request, match, [], false)).match
  expect(match.currentPlayerId).toBe(absent.playerId)
  return { absent, matchId }
}

test('après un tour manqué, « Tu es toujours là ? » laisse un décompte pour répondre', async ({ browser, browserName, request }) => {
  test.skip(browserName !== 'chromium', 'La fenêtre est la même sur WebKit ; le chronométrage serveur est coûteux.')
  test.setTimeout(90_000)
  const { absent, matchId } = await tourManquePuisRetour(request, 'Toujours la')

  const { context, page } = await openGame(browser, absent, matchId, { width: 390, height: 844 })
  try {
    const fenetre = page.getByRole('alertdialog', { name: 'Petite pause ?' })
    await expect(fenetre).toBeVisible()
    // Plus de « Tour manqué 1/3 » : un décompte en secondes.
    // Son tour a commencé : le vrai décompte, plus le « 30 s » gris d'attente.
    await expect(fenetre.locator('.still-there-countdown:not(.is-waiting)')).toBeVisible()
    await expect(fenetre).toContainText('Touche « Je suis là » pour garder ta partie.')
    await expect(fenetre).not.toContainText('/3')
    await page.screenshot({ path: 'output/quality/toujours-la-390.png' })

    await fenetre.getByRole('button', { name: 'Je suis là' }).click()
    await expect(fenetre).toBeHidden()
    // Le serveur a pris la réponse : plus d'échéance, la partie continue.
    await expect.poll(async () => (await loadMatch(request, absent.playerId, matchId)).presenceDeadline ?? null).toBeNull()
    await page.waitForTimeout(E2E_PRESENCE_WINDOW_MS)
    await expect(fenetre).toBeHidden()
    expect((await loadMatch(request, absent.playerId, matchId)).status).toBe('active')
  } finally {
    await context.close()
  }
})

test('sans réponse à « Tu es toujours là ? », la partie est perdue pour l’absent', async ({ browser, browserName, request }) => {
  test.skip(browserName !== 'chromium', 'Même fenêtre que le test précédent.')
  test.setTimeout(90_000)
  const { absent, matchId } = await tourManquePuisRetour(request, 'Absent QA')

  const { context, page } = await openGame(browser, absent, matchId, { width: 360, height: 740 })
  try {
    const fenetre = page.getByRole('alertdialog', { name: 'Petite pause ?' })
    await expect(fenetre).toBeVisible()
    // Il ne répond pas : à 0 s, le serveur clôt la partie, l'écran de fin le dit.
    // F4 (22/10/2026) : le gagnant est nommé, et l'enjeu dit.
    await expect(page.getByText(/remporte la partie : elle s’est arrêtée pendant ta pause\. Elle compte comme une défaite\./)).toBeVisible({ timeout: E2E_PRESENCE_WINDOW_MS + 15_000 })
    const fin = await loadMatch(request, absent.playerId, matchId)
    expect(fin.status).toBe('finished')
    expect(fin.finishReason).toBe('timeout')
    expect(fin.winnerId).not.toBe(absent.playerId)
  } finally {
    await context.close()
  }
})

test('une quête finie pendant la partie s’annonce au coup qui la termine', async ({ browser, request }) => {
  // Le test le plus lourd de la suite : une vraie partie, jouée tour par tour
  // À L'ÉCRAN, jusqu'à ce qu'une quête se termine.
  //
  // POURQUOI IL A BLOQUÉ CINQ DÉPLOIEMENTS. Le tour durait douze secondes, et
  // l'attente de l'éclair « À vous ! » en dure douze aussi (`expect.timeout`).
  // Une machine chargée qui rate la fenêtre de 1,8 s de l'éclair attend donc
  // EXACTEMENT UN TOUR ENTIER, que le joueur observé laisse expirer. Trois fois
  // et la partie est perdue : la capture du CI disait « Vous avez laissé
  // expirer trois de vos tours », 0 à 20. Le test tournait alors en rond
  // jusqu'à épuiser son budget. On lui donnait des secondes ; il fallait lui
  // enlever le chronomètre.
  //
  // CE TOUR-CI DURE DEUX MINUTES (`turnMs`, serveur de test seulement). Aucun
  // geste de Playwright, si lente que soit la machine, ne peut plus manger le
  // tour : une attente ratée coûte douze secondes sur cent vingt, au lieu de
  // coûter la partie. Ce que le test vérifie — le bandeau paraît au coup qui
  // termine la quête — ne dépend pas de la durée du tour.
  test.setTimeout(150_000)
  const TOUR_CONFORTABLE_MS = 120_000
  // Les trois quêtes du jour sont tirées de la date (src/quests.ts) : certaines
  // ne peuvent se terminer qu'à la clôture (« sans indice »), d'autres sont hors
  // de portée du client (les mots en image). Le test ne joue donc que sur une
  // quête réellement suivie en cours de partie, et se saute sinon — plutôt que
  // de devenir un test qui échoue un jour sur deux.
  const { dailyQuests } = await import('../../src/quests')
  const { dailyDateKey } = await import('../../src/dailyDate')
  //
  // LES LETTRES D'ABORD (12/10/2026). Le 11/10, les quêtes du jour étaient
  // « Compléter 5 mots » ET « Poser 12 lettres justes » ; le test prenait la
  // première, les mots, l'amenait à 4 sur 5 — et pendant les tours sans mot
  // fini, les lettres justes s'accumulaient jusqu'à terminer l'AUTRE quête. Le
  // bandeau annonçait « Poser 12 lettres justes », juste, mais pas celle
  // attendue : échec au premier essai, deux déploiements de suite. Amenée à un
  // cran de la fin, la quête des lettres se termine à la première lettre juste,
  // au premier coup : rien ne peut la doubler.
  const quetesDuJour = dailyQuests(dailyDateKey(Date.now()))
  const suivie = quetesDuJour.find(quest => quest.counter === 'lettres') ?? quetesDuJour.find(quest => quest.counter === 'mots')
  test.skip(!suivie, 'Aucune quête suivie en cours de partie aujourd’hui.')

  const { first, second, matchId } = await createNormalMatch(request, 'realtime', 'Quete', TOUR_CONFORTABLE_MS)
  const { context, page } = await openGame(browser, first, matchId, { width: 390, height: 844 })
  try {
    // La quête est amenée à une unité de la fin par le serveur de test.
    await page.evaluate(async compteur => {
      await fetch('/api/auth/quest-progress', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'day', increments: { [compteur.counter]: compteur.target - 1 } }),
      })
    }, { counter: suivie!.counter, target: suivie!.target })
    await page.reload()
    await expect(page.locator('.board')).toBeVisible()

    // Le tour de deux minutes rend inutile le passage à vide qui servait, avant,
    // à repartir sur un tour entier : même entamé par le chargement de la page,
    // il reste largement de quoi jouer. Un tour de moins, c'est aussi une
    // occasion de moins de finir la partie avant la quête.

    const bandeau = page.locator('.mm-quest-achieved')
    // Le bandeau s'efface seul au bout de 3,2 s. Le relire après coup ratait sa
    // fenêtre sur WebKit, plus lent (19/09/2026) : on note son texte À
    // L'INSTANT où il paraît, et c'est ce relevé qu'on vérifie.
    await page.evaluate(() => {
      const vus: string[] = []
      ;(window as unknown as { __bandeauxDeQuete: string[] }).__bandeauxDeQuete = vus
      new MutationObserver(() => {
        for (const element of document.querySelectorAll('.mm-quest-achieved')) {
          const texte = element.textContent ?? ''
          if (texte && !vus.includes(texte)) vus.push(texte)
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true })
    })
    const bandeauxVus = () => page.evaluate(() => (window as unknown as { __bandeauxDeQuete: string[] }).__bandeauxDeQuete)
    for (let tour = 0; tour < 14 && (await bandeauxVus()).length === 0; tour += 1) {
      const etat = await loadMatch(request, first.playerId, matchId)
      if (etat.status !== 'active') break
      if (etat.currentPlayerId === first.playerId) {
        // MON tour se joue À L'ÉCRAN, jamais par l'API : un coup validé par le
        // joueur revient par la réponse de la validation et non par le sondage.
        // Tant que ce test posait aussi mes coups par l'API, il vérifiait un
        // chemin que personne n'emprunte — et le bandeau ne s'affichait dans
        // aucune vraie partie.
        const placements = playablePlacements(etat).slice(0, 3)
        expect(placements.length).toBeGreaterThan(0)
        const premiere = page.locator(`.rack-letter[data-rack-letter="${placements[0].letter}"]:not([disabled])`).first()
        await attendreTourJouable(page, premiere)
        for (const placement of placements) {
          await page.locator(`.rack-letter[data-rack-letter="${placement.letter}"]:not([disabled])`).first().click()
          await page.locator(`[data-cell="${placement.cellIndex}"]`).click()
        }
        await page.getByRole('button', { name: 'Valider' }).click()
        await expect.poll(
          async () => (await loadMatch(request, first.playerId, matchId)).currentPlayerId !== first.playerId,
          { timeout: 15_000 },
        ).toBe(true)
      } else {
        await submitTurn(request, etat, playablePlacements(etat))
        await page.waitForTimeout(600)
      }
    }

    const vus = (await bandeauxVus()).join(' | ')
    expect(vus).toContain('Quête accomplie')
    expect(vus).toContain(suivie!.title)
    // Le bandeau s'efface tout seul : il ne doit pas rester sur le plateau.
    await expect(bandeau).toBeHidden({ timeout: 8_000 })
  } finally {
    await context.close()
    void second
  }
})

test('la grille s’ouvre sur une fenêtre de lecture, et la première lettre lance le tour, chrono plein', async ({ browser, request }) => {
  // Remarque d'un testeur, 17/09/2026 : le premier joueur découvrait la grille
  // pendant que son chronomètre tournait, quand le second avait lu les
  // définitions pendant le tour du premier. Le tour n°1 ne court donc pour
  // personne tant que la fenêtre de lecture n'est pas écoulée.
  //
  // Règle du propriétaire, 23/11/2026 : celui dont c'est le tour peut JOUER pendant
  // la lecture, et sa première lettre la coupe : son tour commence là, chrono plein
  // (match-api/lectureCoupee.ts). 4 abandons de nouveaux venus sur 16 tombaient vers
  // 10 s, devant un écran où rien ne se touchait.
  const { first, second, matchId } = await createNormalMatch(request, 'realtime', 'Lecture')
  const initial = await loadMatch(request, first.playerId, matchId)
  const auTrait = initial.currentPlayerId === first.playerId ? first : second
  const { context, page } = await openGame(browser, auTrait, matchId, { width: 390, height: 844 })

  try {
    // Sans geste, le tour entier court APRÈS la lecture : elle s'ajoute au tour.
    const finDeLecture = new Date(initial.turnStartedAt).getTime()
    expect(new Date(initial.turnEndsAt).getTime() - finDeLecture).toBe(E2E_TURN_DURATION_MS)

    // La consigne est le titre du chevalet, et non plus une bulle posée dessus
    // (15/10/2026) : rien ne la recouvre, et elle ne recouvre rien.
    const bandeau = page.locator('.rack-heading.is-lecture')
    await expect(bandeau).toBeVisible()
    await expect(bandeau).toContainText('À toi, quand tu veux')
    await expect(bandeau).toContainText('Ton chrono part à ta première lettre')
    await expect(page.locator('.turn-reading')).toHaveCount(0)

    // Le chevalet est ouvert pendant la lecture : on pose, au doigt.
    const [placement] = playablePlacements(initial)
    expect(placement).toBeTruthy()
    const lettre = page.getByRole('button', { name: `Lettre ${placement.letter}` }).first()
    await expect(lettre).toBeEnabled()
    const poseeA = Date.now()
    await lettre.click()
    await page.locator(`[data-cell="${placement.cellIndex}"]`).click()
    // Posée AVANT la fin de la lecture : sinon ce test ne prouve rien.
    expect(poseeA).toBeLessThan(finDeLecture)

    // La lecture est coupée, pour l'écran comme pour le serveur : le tour a commencé
    // à la lettre, et il garde toute sa durée.
    await expect(bandeau).toBeHidden()
    const coupe = await loadMatch(request, auTrait.playerId, matchId)
    const debut = new Date(coupe.turnStartedAt).getTime()
    expect(coupe.turnNumber).toBe(1)
    expect(debut).toBeLessThan(finDeLecture)
    expect(new Date(coupe.turnEndsAt).getTime() - debut).toBe(E2E_TURN_DURATION_MS)

    await page.getByRole('button', { name: 'Valider' }).click()
    await expect.poll(async () => (await loadMatch(request, auTrait.playerId, matchId)).turnNumber).toBe(2)
    const apres = await loadMatch(request, auTrait.playerId, matchId)
    expect(apres.board[String(placement.cellIndex)]?.letter).toBe(placement.letter)
    expect(apres.scores[auTrait.playerId]).toBeGreaterThan(0)
  } finally {
    await context.close()
  }
})
