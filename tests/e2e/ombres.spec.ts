import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { lireCatalogueRuntime } from '../../scripts/lib/catalogue.mjs'

// ─────────────────────────────────────────────────────────────────────────────
// LES GRILLES DES OMBRES, SUR LE VRAI CHEMIN (13/12/2026).
//
// Deux écrans, au doigt. L'un décoche « Définitions » sur la page Jouer, l'autre
// n'a gardé que « Ombres » d'une fois précédente ; ils se trouvent, et la grille
// est une grille des ombres. Ils se passent la main : à chaque tour, sur l'écran
// de celui qui regarde, une image de plus se remplit de couleur depuis le bas,
// et la couleur MONTE (animation jouée par le moteur, WebKit compris). Au 7e
// tour, la première est pleine. L'image agrandie montre l'ombre et son calque.
//
// La règle (20 % par tour, l'ordre, la clé) est tenue par matchOmbres.test.ts ;
// le calque lui-même, par src/calqueDeCouleur.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// En CI, ce parcours tourne sur la fixture de tests/fixtures, qui n'a aucune grille
// des ombres (et n'en aura pas : une vraie grille y publierait ses réponses). Il se
// saute alors en le disant ; il tourne sur le vrai catalogue, en local.
const AVEC_OMBRES = (lireCatalogueRuntime().catalogue as { grids: Array<{ ombres?: boolean }> }).grids.some(grille => grille.ombres === true)

const SERVEUR_TEST = `http://127.0.0.1:${process.env.MOTMAN_E2E_PORT ?? '4175'}`

type Identite = ReturnType<typeof identite>

function identite(nom: string) {
  return {
    version: 1, playerId: `guest_${randomUUID()}`, displayName: nom, accountType: 'guest',
    friendCode: randomUUID().slice(0, 6).toUpperCase(), createdAt: new Date().toISOString(),
  }
}

async function session(joueur: Identite): Promise<APIRequestContext> {
  const api = await playwrightRequest.newContext({ baseURL: SERVEUR_TEST, extraHTTPHeaders: { Origin: SERVEUR_TEST } })
  expect((await api.post('/api/auth/bootstrap', { data: { identity: joueur } })).ok()).toBe(true)
  expect((await api.post('/api/social/register', { data: { displayName: joueur.displayName } })).ok()).toBe(true)
  return api
}

async function ouvrir(browser: Browser, joueur: Identite, reglages: Record<string, string> = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await context.addInitScript(({ stocke, avant }) => {
    localStorage.setItem('motman-player-v1', JSON.stringify(stocke))
    localStorage.setItem('motman-first-run-tutorial', JSON.stringify({ version: 99, completedAt: '2026-07-30T12:00:00.000Z' }))
    localStorage.setItem('motman:mot-du-createur', new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()))
    for (const [cle, valeur] of Object.entries(avant)) localStorage.setItem(cle, valeur)
  }, { stocke: joueur, avant: reglages })
  const page = await context.newPage()
  await page.goto('/#jouer')
  return { context, page }
}

async function lire(api: APIRequestContext, joueur: Identite, matchId: string): Promise<{ gridId: string; currentPlayerId: string; turnNumber: number }> {
  const reponse = await api.get(`/api/matches/match/${encodeURIComponent(matchId)}?playerId=${encodeURIComponent(joueur.playerId)}`, { maxRetries: 2 })
  expect(reponse.ok()).toBe(true)
  return await reponse.json()
}

/** Ce que montre chaque image du plateau : ombre seule, ombre et calque, ou couleur pleine. */
async function images(page: Page): Promise<string[]> {
  return await page.locator('.board .clue-entry').evaluateAll(entrees => entrees.map(entree => {
    const imgs = [...entree.querySelectorAll('img')]
    if (imgs.length === 1 && !imgs[0].classList.contains('is-ombre')) return 'pleine'
    return entree.querySelector('.clue-image-couleur') ? 'calque' : 'ombre'
  }))
}

test('une grille des ombres : chaque tour, une image de plus se remplit, et la couleur monte', async ({ browser }) => {
  test.skip(!AVEC_OMBRES, 'le catalogue de test n’a aucune grille des ombres')
  test.setTimeout(150_000)
  const a = identite('Ombres A')
  const b = identite('Ombres B')
  const [apiA, apiB] = await Promise.all([session(a), session(b)])
  const ecranA = await ouvrir(browser, a)
  const ecranB = await ouvrir(browser, b, { 'motman-choix-grilles': 'ombres' })
  try {
    // ── Le choix, au doigt : « Définitions » se décoche, « Ombres » reste ──────
    const definitions = ecranA.page.getByRole('checkbox', { name: /Définitions/ })
    await expect(definitions).toHaveAttribute('aria-checked', 'true')
    await definitions.tap()
    await expect(definitions).toHaveAttribute('aria-checked', 'false')
    await expect(ecranA.page.getByRole('checkbox', { name: /Ombres/ })).toHaveAttribute('aria-checked', 'true')

    await ecranA.page.getByRole('button', { name: 'Jouer une partie normale' }).tap()
    await ecranB.page.getByRole('button', { name: 'Jouer une partie normale' }).tap()
    await expect(ecranA.page.locator('.board')).toBeVisible({ timeout: 30_000 })
    await expect(ecranB.page.locator('.board')).toBeVisible({ timeout: 30_000 })
    const matchId = decodeURIComponent(new URL(ecranA.page.url()).hash.replace('#partie=', ''))
    let partie = await lire(apiA, a, matchId)
    expect(partie.gridId).toMatch(/^ombres-/)

    // Celui qui regarde : l'écran A. Chaque montée de couleur est notée, avec son animation.
    const regarde = ecranA.page
    await regarde.evaluate(() => {
      const fenetre = window as unknown as { montees: Array<{ style: string; animations: number }> }
      fenetre.montees = []
      new MutationObserver(() => {
        for (const calque of document.querySelectorAll<HTMLImageElement>('.clue-image.se-remplit:not([data-vue])')) {
          calque.dataset.vue = '1'
          fenetre.montees.push({ style: calque.getAttribute('style') ?? '', animations: calque.getAnimations().length })
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
    })
    // Six ou sept images selon la grille.
    await expect(regarde.locator('.board .clue-entry.is-ombres').first()).toBeVisible()
    const nombre = await regarde.locator('.board .clue-entry.is-ombres').count()
    expect(nombre).toBeGreaterThanOrEqual(6)
    expect(await images(regarde)).toEqual(Array(nombre).fill('ombre'))

    // ── Ils se passent la main ────────────────────────────────────────────────
    for (let tour = 1; tour <= 6; tour += 1) {
      partie = await lire(apiA, a, matchId)
      expect(partie.turnNumber).toBe(tour)
      const joue = partie.currentPlayerId === a.playerId ? ecranA.page : ecranB.page
      const passer = joue.getByRole('button', { name: 'Passer mon tour' })
      await expect(passer).toBeEnabled({ timeout: 30_000 })
      await passer.tap()
      await expect.poll(async () => (await lire(apiA, a, matchId)).turnNumber, { timeout: 15_000 }).toBe(tour + 1)
      // Au tour suivant, une image de plus est entamée (la première est pleine au 7e).
      const attendues = Math.min(tour, nombre)
      await expect.poll(async () => (await images(regarde)).filter(etat => etat !== 'ombre').length, { timeout: 15_000 }).toBe(attendues)
    }
    expect(await images(regarde)).toContain('pleine')

    // La couleur est montée, d'un cran à la fois, et le moteur a bien joué l'animation.
    const montees = await regarde.evaluate(() => (window as unknown as { montees: Array<{ style: string; animations: number }> }).montees)
    expect(montees.length).toBeGreaterThanOrEqual(5)
    expect(montees.every(montee => montee.animations >= 1)).toBe(true)
    expect(montees.map(montee => montee.style)).toContain('--depuis: 100%; --jusqua: 80%;')

    // ── L'image agrandie : l'ombre et son calque ─────────────────────────────
    // Une fois la couleur montée : pendant l'animation, le plateau se redessine.
    await expect(regarde.locator('.clue-image.se-remplit')).toHaveCount(0)
    const entamee = regarde.locator('.board .clue-entry:has(.clue-image-couleur)').first()
    await entamee.scrollIntoViewIfNeeded()
    await entamee.tap()
    await expect(regarde.getByRole('dialog')).toBeVisible()
    await expect(regarde.locator('.clue-popover-image img')).toHaveCount(2)
  } finally {
    await ecranA.context.close()
    await ecranB.context.close()
    await apiA.dispose()
    await apiB.dispose()
  }
})
