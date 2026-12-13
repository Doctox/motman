import { createBotPersona, type BotSkill } from '../../../src/botOpponents.ts'
import { botSkillForLevel, chooseGrid, createBot, forceDuProchainAdversaire, createMatch, FIRST_TURN_READING_MS, initialMatchState, prepareAtomicMatch, resolveAtomicGridCollision } from './matchSetup.ts'
import type { AdminClient } from '../_shared/supabaseClients.ts'
import { CHAINE_TOUR_MS, REALTIME_TURN_MS, type CatalogGrid, type MatchRow } from './matchModel.ts'
import { lancerPartiePlus } from './matchPlus.ts'

// ─────────────────────────────────────────────────────────────────────────────
// NAISSANCE D'UNE PARTIE.
//
// Deux choses se vérifient ici sans toucher à la base, et une troisième qui est
// la vraie raison de ce fichier.
//
// LA VRAIE RAISON : `botSkillForLevel` fixe des bornes — 17 et 34 — qui doivent
// coïncider avec les plages de niveau de `createBotPersona`, dans un AUTRE
// fichier. Rien ne les liait. Un jour où quelqu'un élargit la plage `regular`
// dans `botOpponents.ts`, le défi du jour se met à annoncer un bot « niveau 35 »
// en lui donnant une force de débutant, et personne ne le voit : le jeu
// continue de tourner, simplement le bot ne vaut plus ce qu'il prétend valoir.
//
// C'est le même motif exactement que la série du défi du jour, où la règle
// écrite deux fois avait divergé sans bruit et privait les joueurs de leurs
// paliers. On ne recopie donc PAS les bornes ici : on les redemande à
// `createBotPersona`, et on exige que les deux fichiers tombent d'accord.
//
// Lancer : npm run test:functions
// ─────────────────────────────────────────────────────────────────────────────

function verifie(condition: boolean, quoi: string): void {
  if (!condition) throw new Error(quoi)
}

const HOTE = 'aaaaaaaa-0000-4000-8000-000000000001'
const INVITE = 'bbbbbbbb-0000-4000-8000-000000000002'

// Grille 6×2 : « MOTIFS » en haut, définitions en bas. Même forme que celle de
// `matchTurns.test.ts` — une grille suffit pour éprouver l'état initial.
const GRILLE: CatalogGrid = {
  id: 'grille-test',
  columns: 6,
  rows: 2,
  clueCells: [0, 1, 2, 3, 4, 5].map(colonne => [1, colonne]),
  words: [{
    answer: 'MOTIFS', direction: 'across', clueCell: [1, 0],
    cells: [0, 1, 2, 3, 4, 5].map(colonne => [0, colonne]),
  }],
}

/** Plage de niveaux réellement produite par `createBotPersona` pour une force. */
function plageObservee(skill: BotSkill): { min: number; max: number } {
  let min = Infinity
  let max = -Infinity
  // Le niveau dérive de la graine ; deux cents tirages couvrent la plage.
  for (let graine = 0; graine < 200; graine += 1) {
    const niveau = createBotPersona(`graine-${graine}`, skill).level
    min = Math.min(min, niveau)
    max = Math.max(max, niveau)
  }
  return { min, max }
}

Deno.test('la force annoncée du bot correspond à son niveau, dans les deux fichiers', () => {
  for (const skill of ['beginner', 'regular', 'expert'] as BotSkill[]) {
    const { min, max } = plageObservee(skill)
    verifie(min <= max, `plage vide pour ${skill}`)
    for (let niveau = min; niveau <= max; niveau += 1) {
      verifie(
        botSkillForLevel(niveau) === skill,
        `niveau ${niveau} produit par la force « ${skill} » est reclassé « ${botSkillForLevel(niveau)} » `
        + `— les bornes de matchSetup.ts et les plages de botOpponents.ts ont divergé`,
      )
    }
  }
})

Deno.test('les plages de force ne se chevauchent pas et ne laissent pas de trou', () => {
  const debutant = plageObservee('beginner')
  const habitue = plageObservee('regular')
  const expert = plageObservee('expert')
  verifie(debutant.max + 1 === habitue.min, `trou ou chevauchement entre débutant (…${debutant.max}) et habitué (${habitue.min}…)`)
  verifie(habitue.max + 1 === expert.min, `trou ou chevauchement entre habitué (…${habitue.max}) et expert (${expert.min}…)`)
})

Deno.test('un niveau hors des plages connues reste classé, jamais indéfini', () => {
  // Le niveau vient de `player_progress`, borné 1-50 par `playerLevel`. Les
  // extrémités doivent répondre quelque chose plutôt que de tomber dans un cas
  // non traité — un bot sans force n'aurait aucun comportement.
  for (const niveau of [1, 5, 49, 50]) {
    const force = botSkillForLevel(niveau)
    verifie(
      force === 'beginner' || force === 'regular' || force === 'expert',
      `niveau ${niveau} n'a pas de force`,
    )
  }
})

Deno.test('l’état initial donne à chacun un chevalet, un score nul et aucune case posée', () => {
  const etat = initialMatchState(GRILLE, HOTE, INVITE, null, null)
  verifie(etat.playerIds.length === 2, 'deux joueurs attendus')
  verifie(Object.keys(etat.board).length === 0, 'le plateau doit être vide au premier tour')
  verifie(etat.scores[HOTE] === 0 && etat.scores[INVITE] === 0, 'les scores doivent partir de zéro')
  verifie((etat.racks[HOTE] ?? []).length > 0, 'l’hôte doit avoir un chevalet')
  verifie((etat.racks[INVITE] ?? []).length > 0, 'l’invité doit avoir un chevalet')
  verifie(etat.lastTurn === null, 'aucun tour ne doit précéder le premier')
  verifie(etat.hint === null, 'aucun indice ne doit être en cours')
})

Deno.test('la difficulté affichée suit la force du bot, et vaut « normal » sans bot', () => {
  const sansBot = initialMatchState(GRILLE, HOTE, INVITE, null, null)
  verifie(sansBot.difficulty === 'normal', 'une partie entre humains est « normal »')

  for (const [skill, attendu] of [['beginner', 'easy'], ['regular', 'normal'], ['expert', 'hard']] as const) {
    const bot = { playerId: INVITE, ...createBotPersona('graine-fixe', skill) }
    const etat = initialMatchState(GRILLE, HOTE, INVITE, null, bot)
    verifie(
      etat.difficulty === attendu,
      `un bot « ${skill} » doit donner la difficulté « ${attendu} », obtenu « ${etat.difficulty} »`,
    )
  }
})

// ─────────────────────────────────────────────────────────────────────────────
// LES GRILLES À THÈME NE SORTENT JAMAIS EN PARTIE NORMALE.
//
// Elles restent `active` en base — le défi du jour ne sert qu'une grille active
// — et entreraient donc dans le tirage de toutes les parties sans le filtre de
// `chooseGrid`. Le joueur arriverait au défi en connaissant les réponses.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Une base réduite à ce que `chooseGrid` lit.
 *
 * Il en lit maintenant DEUX : la projection légère `server_grid_selection` pour
 * tirer, puis `server_grid_catalog` pour charger la seule grille retenue. Le
 * faux client retient donc le filtre `eq('id', …)`, sans quoi il servirait
 * toujours la première grille et les bancs d'essai ci-dessous ne vérifieraient
 * plus rien.
 */
function baseCatalogue(grilles: CatalogGrid[], lectures: { lignes: number } = { lignes: 0 }, sansColonneOmbres = false): AdminClient {
  const resultat = (donnees: (filtres: Record<string, unknown>) => unknown) => {
    const filtres: Record<string, unknown> = {}
    const chainable: Record<string, unknown> = {}
    for (const methode of ['select', 'in', 'neq', 'is', 'not', 'or', 'order', 'limit', 'gte', 'lte', 'range']) {
      chainable[methode] = () => chainable
    }
    chainable.eq = (colonne: string, valeur: unknown) => {
      filtres[colonne] = valeur
      return chainable
    }
    const resoudre = () => sansColonneOmbres && 'ombres' in filtres
      ? { data: null, error: { code: '42703', message: 'column server_grid_selection.ombres does not exist' } }
      : { data: donnees(filtres), error: null }
    chainable.maybeSingle = () => Promise.resolve(resoudre())
    chainable.single = () => Promise.resolve(resoudre())
    chainable.then = (suite: (v: unknown) => unknown) => suite(resoudre())
    return chainable
  }
  return {
    from: (table: string) => {
      if (table === 'server_grid_selection') {
        return resultat(filtres => {
          const lignes = grilles
            .filter(grille => !('ombres' in filtres) || (grille.ombres === true) === filtres.ombres)
            .map(grille => ({
              id: grille.id,
              daily_only: grille.dailyOnly === true,
              ombres: grille.ombres === true,
              words: grille.words.map(mot => ({ answer: mot.answer })),
            }))
          lectures.lignes += lignes.length
          return lignes
        })
      }
      if (table === 'server_grid_catalog') {
        return resultat(filtres => {
          const trouvee = grilles.find(grille => grille.id === filtres.id)
          return trouvee ? { payload: trouvee } : null
        })
      }
      return resultat(() => [])
    },
  } as unknown as AdminClient
}

function grilleNommee(id: string, reponse: string, theme?: string): CatalogGrid {
  return { ...GRILLE, id, words: [{ ...GRILLE.words[0], answer: reponse }], ...(theme ? { theme, dailyOnly: true } : {}) }
}

Deno.test('une grille à thème ne sort jamais en partie normale', async () => {
  const admin = baseCatalogue([
    grilleNommee('ordinaire-a', 'MOTIFS'),
    grilleNommee('ordinaire-b', 'TAPIRS'),
    ...['CASTOR', 'MOUTON', 'LAPINS', 'RENARD', 'CHEVAL'].map((reponse, k) => grilleNommee(`animaux-${k + 1}`, reponse, 'Animaux')),
  ])
  const servies = new Set<string>()
  for (let graine = 0; graine < 200; graine += 1) {
    servies.add((await chooseGrid(admin, `graine-${graine}`, [HOTE])).id)
  }
  verifie(![...servies].some(id => id.startsWith('animaux-')), `grille à thème servie en partie normale : ${[...servies].join(', ')}`)
  verifie(servies.size === 2, `les deux grilles ordinaires devraient tourner, servies : ${[...servies].join(', ')}`)
})

// ─────────────────────────────────────────────────────────────────────────────
// LES GRILLES DES OMBRES SUIVENT LES CASES DU JOUEUR (13/12/2026).
//
// Sans choix — classée, clients d'avant les ombres —, jamais d'ombres : un téléphone
// qui ne sait pas les montrer afficherait leurs images en couleur dès le début. Les
// deux cases cochées : une part fixe, sinon « la moins jouée d'abord » sortirait les
// grilles neuves des ombres presque à chaque partie.
// ─────────────────────────────────────────────────────────────────────────────

function catalogueAvecOmbres(nombreDOmbres: number): AdminClient {
  return baseCatalogue([
    ...['MOTIFS', 'TAPIRS', 'CASTOR', 'MOUTON'].map((reponse, k) => grilleNommee(`grille-${k + 1}`, reponse)),
    ...['GIRAFE', 'FUSEES', 'ANANAS'].slice(0, nombreDOmbres).map((reponse, k) => ({ ...grilleNommee(`ombres-${k + 1}`, reponse), ombres: true })),
  ])
}

async function idsServis(admin: AdminClient, choix?: 'definitions' | 'ombres' | 'les-deux', tirages = 200): Promise<string[]> {
  const ids: string[] = []
  for (let graine = 0; graine < tirages; graine += 1) ids.push((await chooseGrid(admin, `graine-${graine}`, [HOTE], undefined, undefined, choix)).id)
  return ids
}

Deno.test('sans choix, ou « Définitions » seules, aucune grille des ombres ne sort', async () => {
  const admin = catalogueAvecOmbres(3)
  for (const choix of [undefined, 'definitions'] as const) {
    const servies = await idsServis(admin, choix)
    verifie(!servies.some(id => id.startsWith('ombres-')), `grille des ombres servie avec le choix ${choix ?? 'absent'}`)
  }
})

Deno.test('« Ombres » seules : que des grilles des ombres', async () => {
  const servies = await idsServis(catalogueAvecOmbres(3), 'ombres')
  verifie(servies.every(id => id.startsWith('ombres-')), 'une grille à définitions est sortie pour « Ombres » seules')
  verifie(new Set(servies).size === 3, 'les trois grilles des ombres devraient tourner')
})

Deno.test('« Ombres » seules sans aucune grille des ombres : la partie a quand même une grille', async () => {
  const servies = await idsServis(catalogueAvecOmbres(0), 'ombres', 20)
  verifie(servies.every(id => id.startsWith('grille-')), 'le repli doit servir une grille à définitions')
})

Deno.test('le tirage ne lit que le type de grille tiré', async () => {
  // 13/12/2026 : la lecture du tirage passait 300 Ko avec les grilles des ombres.
  const lectures = { lignes: 0 }
  const grilles = [
    ...['MOTIFS', 'TAPIRS', 'CASTOR', 'MOUTON'].map((reponse, k) => grilleNommee(`grille-${k + 1}`, reponse)),
    ...['GIRAFE', 'FUSEES', 'ANANAS'].map((reponse, k) => ({ ...grilleNommee(`ombres-${k + 1}`, reponse), ombres: true as const })),
  ]
  await chooseGrid(baseCatalogue(grilles, lectures), 'graine', [HOTE], undefined, undefined, 'definitions')
  verifie(lectures.lignes === 4, `une partie à définitions a lu ${lectures.lignes} lignes au lieu de 4`)
  lectures.lignes = 0
  await chooseGrid(baseCatalogue(grilles, lectures), 'graine', [HOTE], undefined, undefined, 'ombres')
  verifie(lectures.lignes === 3, `une partie des ombres a lu ${lectures.lignes} lignes au lieu de 3`)
})

Deno.test('avant la migration (colonne « ombres » absente), le tirage lit tout et sert une grille à définitions', async () => {
  const grilles = ['MOTIFS', 'TAPIRS'].map((reponse, k) => grilleNommee(`grille-${k + 1}`, reponse))
  const servie = await chooseGrid(baseCatalogue(grilles, { lignes: 0 }, true), 'graine', [HOTE], undefined, undefined, 'les-deux')
  verifie(servie.id.startsWith('grille-'), 'le tirage aurait dû se replier sur la lecture complète')
})

Deno.test('les deux cases cochées : environ 40 % de grilles des ombres', async () => {
  const servies = await idsServis(catalogueAvecOmbres(3), 'les-deux', 1000)
  const part = servies.filter(id => id.startsWith('ombres-')).length / servies.length
  verifie(part > 0.33 && part < 0.47, `part des ombres hors de la fourchette voulue : ${Math.round(part * 100)} %`)
})

Deno.test('le choix des cases est gardé dans l’état, et seulement s’il ouvre aux ombres', async () => {
  const admin = catalogueAvecOmbres(3)
  const avec = await prepareAtomicMatch(admin, HOTE, INVITE, 'realtime', null, null, 'classique', null, 'ombres')
  verifie(avec.state.choixDeGrilles === 'ombres', 'le choix « ombres » doit rester dans l’état pour la grille de rechange')
  verifie(avec.grid.id.startsWith('ombres-'), 'la grille tirée doit être une grille des ombres')
  const sans = await prepareAtomicMatch(admin, HOTE, INVITE, 'realtime', null, null, 'classique', null, 'definitions')
  verifie(!('choixDeGrilles' in sans.state), 'un choix « définitions » ne doit rien ajouter à l’état')
})

// ─────────────────────────────────────────────────────────────────────────────
// LE DÉFI DU JOUR ET LA COLLISION DE GRILLE (22/10/2026, ménage K4).
//
// `createMatch` ne sert plus qu'au défi du jour. Quand la grille du calendrier
// manque, il en tire une ; si une autre partie du joueur, ouverte une seconde
// plus tôt, a pris la même, la plus jeune cède — et doit rester un défi du jour.
// La grille du CALENDRIER, elle, ne tourne jamais : tous les joueurs du jour la
// partagent. Ces deux bancs tiennent la parade quand elle n'est plus écrite
// qu'une fois (`resolveAtomicGridCollision`).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Une base où, dès que la partie est écrite, une autre partie du joueur — plus
 * ancienne — occupe la grille qu'elle vient de tirer : deux créations à la même
 * seconde. Retient ce que `createMatch` écrit.
 */
function baseEnCollision(grilles: CatalogGrid[]) {
  const misesAJour: Array<Record<string, unknown>> = []
  let partie: Record<string, unknown> | null = null
  let grilleOccupee: string | null = null
  const requete = (donnees: (filtres: Record<string, unknown>, ecriture: Record<string, unknown> | null) => unknown) => {
    const filtres: Record<string, unknown> = {}
    let ecriture: Record<string, unknown> | null = null
    const chainable: Record<string, unknown> = {}
    for (const methode of ['select', 'neq', 'is', 'not', 'or', 'order', 'limit', 'gte', 'lte', 'range']) chainable[methode] = () => chainable
    chainable.eq = (colonne: string, valeur: unknown) => { filtres[colonne] = valeur; return chainable }
    chainable.in = (colonne: string, valeurs: unknown) => { filtres[colonne] = valeurs; return chainable }
    chainable.insert = (valeurs: Record<string, unknown>) => { ecriture = { insert: valeurs }; return chainable }
    chainable.update = (valeurs: Record<string, unknown>) => { ecriture = { update: valeurs }; return chainable }
    const resoudre = () => ({ data: donnees(filtres, ecriture), error: null })
    chainable.maybeSingle = () => Promise.resolve(resoudre())
    chainable.single = () => Promise.resolve(resoudre())
    chainable.then = (suite: (v: unknown) => unknown) => suite(resoudre())
    return chainable
  }
  const admin = {
    rpc: () => requete(() => []),
    from: (table: string) => {
      if (table === 'server_grid_selection') {
        return requete(() => grilles.map(grille => ({ id: grille.id, daily_only: false, words: grille.words.map(mot => ({ answer: mot.answer })) })))
      }
      if (table === 'server_grid_catalog') {
        return requete(filtres => {
          const trouvee = grilles.find(grille => grille.id === filtres.id)
          return trouvee ? { payload: trouvee } : null
        })
      }
      if (table === 'match_participants') {
        // Avant l'écriture de la partie, l'autre n'existe pas encore : chacune tire sans voir l'autre.
        return requete((_filtres, ecriture) => ecriture ? null : partie ? [{ match_id: 'partie-ancienne' }] : [])
      }
      if (table === 'server_matches') {
        return requete((_filtres, ecriture) => {
          if (ecriture?.insert) {
            const valeurs = ecriture.insert as Record<string, unknown>
            grilleOccupee = String(valeurs.grid_id)
            partie = { ...valeurs, id: 'partie-du-defi', created_at: '2026-10-22T10:00:01.000Z', updated_at: '2026-10-22T10:00:01.000Z' }
            return partie
          }
          if (ecriture?.update) {
            misesAJour.push(ecriture.update as Record<string, unknown>)
            partie = { ...partie, ...(ecriture.update as Record<string, unknown>) }
            return partie
          }
          return [{ id: 'partie-ancienne', grid_id: grilleOccupee, created_at: '2026-10-22T10:00:00.000Z' }]
        })
      }
      // Aucune partie dans l'historique : la force de son adversaire part de son niveau.
      if (table === 'grid_player_history') return requete(() => null)
      return requete(() => [])
    },
  } as unknown as AdminClient
  return { admin, misesAJour, grilleOccupee: () => grilleOccupee }
}

const BOT_DU_DEFI = { playerId: 'cccccccc-0000-4000-8000-000000000003', ...createBotPersona('bot-du-defi', 'regular') }
const TROIS_GRILLES = [grilleNommee('ordinaire-a', 'MOTIFS'), grilleNommee('ordinaire-b', 'TAPIRS'), grilleNommee('ordinaire-c', 'CASTOR')]

Deno.test('un défi du jour sans sa grille du calendrier cède une grille occupée, et reste un défi', async () => {
  const { admin, misesAJour, grilleOccupee } = baseEnCollision(TROIS_GRILLES)
  const { row, grid } = await createMatch(admin, HOTE, BOT_DU_DEFI.playerId, 'solo', 'realtime', null, BOT_DU_DEFI, {
    isDaily: true, dailyDate: '2026-10-22', forcedGridId: 'absente-du-catalogue',
  })
  verifie(misesAJour.length === 1, `une seule rotation attendue, obtenu ${misesAJour.length}`)
  verifie(grid.id !== grilleOccupee(), `la partie la plus jeune devait céder ${grilleOccupee()}`)
  verifie(row.grid_id === grid.id && misesAJour[0].grid_id === grid.id, 'la grille écrite est celle rendue')
  verifie(row.state.isDaily === true && row.state.dailyDate === '2026-10-22', 'la grille a tourné, mais la partie doit rester le défi du jour')
  verifie((row.state.racks[HOTE] ?? []).length > 0, 'un chevalet neuf, tiré dans la nouvelle grille')
})

Deno.test('la grille du calendrier ne tourne jamais, même occupée ailleurs', async () => {
  const { admin, misesAJour } = baseEnCollision(TROIS_GRILLES)
  const { row, grid } = await createMatch(admin, HOTE, BOT_DU_DEFI.playerId, 'solo', 'realtime', null, BOT_DU_DEFI, {
    isDaily: true, dailyDate: '2026-10-22', forcedGridId: 'ordinaire-b',
  })
  verifie(misesAJour.length === 0, 'la grille du jour est partagée par tous : elle ne cède pas')
  verifie(grid.id === 'ordinaire-b' && row.grid_id === 'ordinaire-b', `grille du jour attendue, obtenu ${grid.id}`)
  verifie(row.state.isDaily === true, 'la partie est le défi du jour')
})

Deno.test('un duel en chaîne : 30 s au premier tour, et une grille de rechange ne change pas la partie', async () => {
  const { admin, misesAJour } = baseEnCollision(TROIS_GRILLES)
  const prepare = await prepareAtomicMatch(admin, HOTE, INVITE, 'realtime', null, null, 'chaine')
  verifie(prepare.endsAt.getTime() - prepare.startedAt.getTime() === CHAINE_TOUR_MS, 'un tour de 30 s')
  verifie(prepare.startedAt.getTime() - Date.now() > FIRST_TURN_READING_MS - 2_000, 'après la fenêtre de lecture, comme en temps limité')
  verifie(prepare.state.chaine?.tour === 1 && prepare.state.chaine.lettres.length === 0, 'une chaîne neuve')
  const { data } = await (admin.from('server_matches') as unknown as { insert: (v: unknown) => { select: () => { single: () => Promise<{ data: MatchRow }> } } })
    .insert({ grid_id: prepare.grid.id, state: prepare.state, turn_number: 1 }).select().single()
  const { row } = await resolveAtomicGridCollision(admin, data, prepare.grid, HOTE, INVITE, null, null, prepare.selectionSeed)
  verifie(misesAJour.length === 1, `une rotation attendue, obtenu ${misesAJour.length}`)
  verifie(row.grid_id !== prepare.grid.id, 'la plus jeune cède sa grille')
  verifie(Boolean(row.state.chaine), 'et reste un duel en chaîne : sans ça, ce serait une partie de 45 s pour un tour de 30')

  const ordinaire = await prepareAtomicMatch(admin, HOTE, INVITE, 'realtime', null, null)
  verifie(ordinaire.state.chaine === undefined, 'une partie ordinaire n’en porte aucune trace')
  verifie(ordinaire.endsAt.getTime() - ordinaire.startedAt.getTime() === REALTIME_TURN_MS, '45 s, comme avant')
})

Deno.test('le prochain adversaire en chaîne repart de la dernière partie, ou du niveau', async () => {
  const lectures: Array<Record<string, unknown>> = []
  const historique = (ligne: Record<string, unknown> | null) => {
    const requete = {
      select: () => requete,
      eq: (colonne: string, valeur: unknown) => { lectures.push({ [colonne]: valeur }); return requete },
      not: (colonne: string, operateur: string) => { lectures.push({ [colonne]: operateur }); return requete },
      is: (colonne: string, valeur: unknown) => { lectures.push({ [colonne]: valeur }); return requete },
      order: () => requete,
      limit: () => requete,
      maybeSingle: () => Promise.resolve({ data: ligne, error: null }),
    }
    return { from: () => requete } as unknown as AdminClient
  }
  verifie(await forceDuProchainAdversaire(historique(null), HOTE, 'regular') === 0.5, 'sans partie : la force de son niveau')
  verifie(lectures.some(lecture => lecture.famille_force === null), 'En chaîne ne lit que sa famille')
  lectures.length = 0
  verifie(await forceDuProchainAdversaire(historique({ force_adversaire: 0.2, outcome: 'win' }), HOTE, 'regular', 'classique') === 0.24, 'une partie à thème : sa dernière partie à thème')
  verifie(lectures.some(lecture => lecture.famille_force === 'classique'), 'chaque famille lit la sienne')
  lectures.length = 0
  verifie(await forceDuProchainAdversaire(historique({ force_adversaire: 0.8, outcome: 'win' }), HOTE, 'regular') === 0.84, 'il a gagné : plus fort')
  verifie(await forceDuProchainAdversaire(historique({ force_adversaire: 0.8, outcome: 'loss' }), HOTE, 'regular') === 0.74, 'il a perdu : moins fort')
  verifie(lectures.some(lecture => lecture.user_id === HOTE), 'la sienne, pas celle d’un autre')
  verifie(lectures.some(lecture => lecture.force_adversaire === 'is'), 'seulement les parties qui en portent une')
  verifie(createBot('graine', 'expert', 0.8).force === 0.8, 'le bot la garde')
  verifie(createBot('graine', 'expert').force === undefined, 'ailleurs, aucune')
})

Deno.test('la partie au calme lancée pour de bon : seul, sans échéance, même après une grille de rechange', async () => {
  const { admin, misesAJour } = baseEnCollision(TROIS_GRILLES)
  const { row } = await lancerPartiePlus(admin, HOTE, { theme: null, calme: true })
  verifie(misesAJour.length === 1, 'la grille occupée doit céder, pour éprouver le changement')
  verifie(row.pace === 'async', 'en base, une partie en temps illimité')
  verifie(row.mode === 'solo', 'personne en recherche ne peut prendre sa place')
  verifie(row.state.calme === true && Boolean(row.state.chaine), 'la grille a changé : toujours au calme, lettre par lettre')
  verifie(Date.parse(row.turn_ends_at) - Date.now() > 9 * 365 * 86_400_000, 'pas d’échéance')
  verifie(row.current_player_id === HOTE, 'c’est à lui')
  const personne = row.state.playerIds.find(id => id !== HOTE)!
  verifie((row.state.racks[personne] ?? []).length === 0, 'personne d’autre ne garde de lettres')
  verifie((row.state.racks[HOTE] ?? []).length > 0, 'lui a son chevalet')
  verifie(row.state.bot?.force === undefined, 'pas d’adversaire, pas de force')
})

Deno.test('une partie à thème avec chrono lancée pour de bon : le thème, en temps limité, dans la grille tirée', async () => {
  const grilles = [grilleNommee('sport-a', 'MOTIFS', 'Sport')]
  const { admin, misesAJour } = baseEnCollision(grilles)
  const { row, grid } = await lancerPartiePlus(admin, HOTE, { theme: 'Sport', calme: false })
  verifie(grid.id === 'sport-a' && row.grid_id === 'sport-a', 'la grille du thème')
  verifie(misesAJour.length === 0, 'une grille choisie ne tourne pas')
  verifie(row.pace === 'realtime' && row.state.calme === undefined, 'avec chrono')
  verifie(row.state.themeChoisi === 'Sport', 'la partie dit son thème')
  verifie(Date.parse(row.turn_ends_at) - Date.now() < 2 * 60_000, 'un tour de 45 s, après la lecture')
})
