import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { lireCatalogueRuntime, pluginCatalogue } from './lib/catalogue.mjs'

// La projection runtime (vraie ou fixture), celle que lit generator.ts : le
// catalogue source vit dans l'atelier privé, absent de la CI.
const { catalogue: catalog, reel } = lireCatalogueRuntime()
const blacklist = JSON.parse(await readFile(new URL('../src/data/editorial.blacklist.json', import.meta.url), 'utf8'))

const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'silent',
  plugins: [pluginCatalogue()],
  server: { middlewareMode: true },
})

try {
  const dimensionsModule = await vite.ssrLoadModule('/src/gridDimensions.ts')
  const generatorModule = await vite.ssrLoadModule('/src/generator.ts')
  const policyModule = await vite.ssrLoadModule('/src/gridCatalogPolicy.ts')
  const selectionModule = await vite.ssrLoadModule('/src/gridSelection.ts')
  const { gridCellCoordinates, gridCellIndex, resolveGridDimensions } = dimensionsModule
  const { generateGrid, generateGridById, validateGrid } = generatorModule
  const { isCatalogGridPlayable } = policyModule
  const { selectGridForPlayers } = selectionModule

  assert.deepEqual(resolveGridDimensions({ columns: 7, rows: 8 }), { columns: 7, rows: 8 })
  assert.equal(gridCellIndex({ columns: 7, rows: 8 }, 7, 6), 55)
  assert.deepEqual(gridCellCoordinates({ columns: 7, rows: 8 }, 55), { row: 7, column: 6 })
  assert.throws(() => resolveGridDimensions({ columns: 9 }), /invalides/)
  assert.throws(() => resolveGridDimensions({ size: 9 }), /invalides/)
  assert.throws(() => resolveGridDimensions({ columns: 9, rows: 10 }), /invalides/)

  const cells = Array.from({ length: 56 }, () => ({ kind: 'clue', entries: [] }))
  const answer = 'CHAT'
  const word = { answer, clue: 'Félin', difficulty: 1, theme: 'test', id: 'pilot:word:1', row: 1, col: 1, direction: 'across' }
  answer.split('').forEach((solution, offset) => {
    cells[gridCellIndex({ columns: 7, rows: 8 }, 1, 1 + offset)] = { kind: 'letter', solution, wordIds: [word.id] }
  })
  const validation = validateGrid({ columns: 7, rows: 8, cells, words: [word] })
  assert.equal(validation.valid, true, validation.errors.join('; '))
  assert.equal(validation.score, 100)

  // Les chiffres du catalogue publié ne valent que pour lui, pas pour la fixture.
  //
  // Et ils ne bloquent que sur la machine du propriétaire. En CI, le catalogue
  // est TIRÉ DE LA BASE (pull_runtime_catalog.mjs) : publier un nouveau
  // catalogue depuis l'atelier change ces chiffres sans qu'aucun commit touche
  // ce fichier, et ferait échouer tous les déploiements suivants — correctifs
  // urgents compris — jusqu'à ce qu'on les recopie ici. En CI, un écart est
  // donc SIGNALÉ (avertissement dans le journal) sans bloquer ; les contrôles
  // de structure qui suivent restent bloquants partout.
  if (reel) {
    const attendus = [
      ['version', catalog.version, 49],
      // v49 (13/12) : les grilles des ombres, 243 grilles dont chaque définition est une image
      // (1 469 dessins), dans le tirage normal et au défi du mercredi et du dimanche.
      // v48 (16/11) : grilles à thème plus faciles, 143 définitions réécrites et 63 dessins
      // (aucune grille ne change).
      // v47 (16/11) : correctif du défi du 15/11, 40 définitions réécrites (aucune grille,
      // aucun dessin ne change).
      // v46 (06/11) : revue stricte, 4 356 définitions plus faciles et 24 dessins composés.
      // v45 (06/11) : revue complète (710 définitions changées en dessins, 177 réécrites)
      // et 42 grilles normales retirées du tirage, pour des mots déplacés dans un jeu familial.
      // v44 (05/11) : lot « normales-12 », 152 grilles de rotation.
      // v43 (04/11) : huit thèmes grossis (145 grilles), une révision des normales qui
      // change des définitions en dessins, et onze grilles retirées du tirage (mots rares).
      // v42 (16/10) : Atelier & Maison change toutes ses grilles — 25 neuves
      // (« theme-atelier-20261016 ») pour les 15 anciennes, retirées du défi.
      // v41 (13/10) : neuf lots — quatre thèmes neufs (Stars, Enfants, Transports &
      // Moteurs, Mots d'aujourd'hui), quatre thèmes grossis de 5 à 25 grilles,
      // et « normales-11 », 200 grilles de rotation. v40 (11/10) : les 24 thèmes du défi regroupés en 16, aux noms de Grid
      // Studio (mêmes grilles, mêmes chiffres). v39 (29/09) : lot « normales-10 », 124 grilles de rotation, et neuf
      // grilles retirées du tirage (un nom et son verbe dans la même grille,
      // EQUIPE/EQUIPER…). v38 (25/09) : trois thèmes neufs, Justice & Droit, Maison, Mer & Marine
      // (15 grilles à thème). v37 (23/09) : lot « normales-9 », 117 grilles de
      // rotation. v36 (22/09) : six thèmes neufs (30 grilles à thème).
      // 262 en v35 → 292 → 409 → 424 → 539 → 904 → 914 → 1048 → 1200 → 1158 → 1401.
      ['grilles', catalog.grids.length, 1401],
      // 413 en v35 ; les lots v36 à v38 en ont apporté 116, la v39 112 moins
      // les 11 des grilles retirées ; la v41, 224 ; la v42, 19 moins 15 ;
      // la v43, 154 des lots, plus 236 moins 43 de la révision, moins 10 des grilles retirées ; la v44, 369 ; la v45, 710 de la revue moins 64 des grilles retirées ; la v46, 24 ; la v48, 63 ; la v49, 1 469 (grilles des ombres).
      ['mots en image', catalog.grids.reduce((count, grid) => count + grid.words.filter(word => word.image).length, 0), 3766],
      // Les grilles à thème du défi du jour : 75 en v35, +30 en v36, +15 en v38, +165 en v41, +25 −15 en v42, +145 en v43.
      ['grilles réservées au défi du jour', catalog.grids.filter(grid => grid.dailyOnly).length, 440],
    ]
    for (const [libelle, obtenu, attendu] of attendus) {
      if (obtenu === attendu) continue
      if (process.env.CI) {
        console.log(`::warning::Catalogue réel — ${libelle} : ${obtenu}, ce script en attend ${attendu}. Nouveau catalogue publié ? Recopier les chiffres dans scripts/test_grid_dimensions.mjs (non bloquant en CI).`)
      } else {
        assert.equal(obtenu, attendu, `Catalogue réel — ${libelle} : ${obtenu}, attendu ${attendu}.`)
      }
    }
  }
  // Aucun dessin ne part avec un titre ou une description (19/09/2026) : neuf en
  // portaient un, deux y écrivaient la réponse (« Fer à repasser »). La
  // projection les assainit (scripts/lib/dessinsIndices.mjs) ; ceci le vérifie,
  // en CI aussi, sur le catalogue tiré de la base.
  //
  // Et tout dessin est un SVG EN LIGNE (12/11/2026, audit n° 12) : c'est le seul
  // format que `publicGrid` nettoie avant de l'envoyer au téléphone
  // (src/publicClue.ts). Une adresse de fichier, un PNG ou un JPEG partiraient
  // tels quels, nom de fichier et métadonnées compris — et le nom d'un dessin
  // porte souvent sa réponse (« fer-a-repasser.svg »).
  for (const grid of catalog.grids) {
    for (const word of grid.words) {
      if (!word.image) continue
      const asset = String(word.image.asset ?? '')
      assert.ok(asset.startsWith('data:image/svg+xml'), `Un dessin de ${grid.id} n'est pas un SVG en ligne : il partirait au téléphone sans être nettoyé.`)
      if (!asset.startsWith('data:image/svg+xml;base64,')) continue
      const svg = Buffer.from(asset.slice(asset.indexOf(',') + 1), 'base64').toString('utf8')
      assert.ok(!/<title|<desc/i.test(svg), `Un dessin de ${grid.id} porte encore un titre ou une description.`)
    }
  }
  assert.ok(catalog.grids.every(grid => grid.columns === 7 && grid.rows === 8 && grid.size === undefined))
  assert.ok(catalog.grids.every(grid => grid.difficulty === undefined))
  assert.equal(new Set(catalog.grids.map(grid => grid.id)).size, catalog.grids.length)
  const playableSources = catalog.grids.filter(isCatalogGridPlayable)
  // Les grilles à thème sont RÉSERVÉES au défi du jour : le défi les charge par
  // leur identifiant, mais aucun tirage ne doit les servir. Les contrôles de
  // tirage ci-dessous portent donc sur les seules grilles de rotation.
  const rotationSources = playableSources.filter(grid => !grid.dailyOnly)
  for (const grid of catalog.grids.filter(grid => grid.dailyOnly)) {
    assert.ok(typeof grid.theme === 'string' && grid.theme.trim() !== '', `${grid.id} : grille réservée au défi sans libellé de thème`)
    assert.ok(grid.blockedCells?.length, `${grid.id} : grille à thème sans case noire`)
  }
  const storedQuarantines = catalog.grids.filter(grid => blacklist.quarantinedGridIds.includes(grid.id))
  assert.ok(storedQuarantines.every(grid => !playableSources.includes(grid)))
  assert.ok(playableSources.length > 0, 'Le catalogue doit conserver au moins une grille jouable.')
  for (const source of playableSources) {
    const generated = await generateGridById(source.id)
    assert.equal(generated.cells.length, 56)
    assert.equal(generated.columns, 7)
    assert.equal(generated.rows, 8)
    assert.equal(generated.validation.valid, true, `${source.id}: ${generated.validation.errors.join('; ')}`)
    assert.equal(generated.version, `offline-catalog-${catalog.version}`)
  }
  // Les grilles des ombres (13/12/2026, src/grillesOmbres.ts) : jamais de thème ni de
  // réserve, toutes leurs définitions en images, et jamais hors ligne, où personne ne
  // ferait revenir leurs couleurs. Le tirage en ligne, lui, les atteint (plus bas).
  for (const grid of catalog.grids.filter(grid => grid.ombres === true)) {
    assert.ok(!grid.dailyOnly && !grid.theme, `${grid.id} : grille des ombres réservée au défi ou à thème`)
    assert.ok(grid.words.every(word => word.image), `${grid.id} : grille des ombres avec une définition écrite`)
  }
  const horsLigneSources = rotationSources.filter(grid => grid.ombres !== true)
  const chosenIds = new Set()
  for (let seed = 0; seed < horsLigneSources.length; seed += 1) {
    chosenIds.add((await generateGrid(seed, seed % 2 ? 'easy' : 'hard')).id)
  }
  assert.equal(chosenIds.size, horsLigneSources.length)
  assert.ok(![...chosenIds].some(id => catalog.grids.find(grid => grid.id === id)?.dailyOnly),
    'Une grille réservée au défi du jour est sortie au tirage générique.')
  assert.ok(![...chosenIds].some(id => catalog.grids.find(grid => grid.id === id)?.ombres),
    'Une grille des ombres est sortie au tirage hors ligne.')
  const excludedIds = horsLigneSources.slice(0, 3).map(grid => grid.id)
  const availableSources = horsLigneSources.filter(grid => !excludedIds.includes(grid.id))
  const chosenAfterExclusion = new Set()
  for (let seed = 0; seed < availableSources.length; seed += 1) {
    const selected = await generateGrid(seed, 'normal', excludedIds)
    assert.ok(!excludedIds.includes(selected.id))
    chosenAfterExclusion.add(selected.id)
  }
  assert.equal(chosenAfterExclusion.size, availableSources.length)

  const productionSelection = new Set()
  const allPublishedAnswers = rotationSources.flatMap(grid => grid.words.map(word => word.answer))
  for (let seed = 0; seed < 20_000; seed += 1) {
    productionSelection.add(selectGridForPlayers({
      grids: rotationSources,
      recentGridIdsByPlayer: [[]],
      globalCooldownAnswers: allPublishedAnswers,
      popularity: rotationSources.map((grid, index) => ({ gridId: grid.id, score: index })),
      seed: `production-${seed}`,
    }).grid.id)
  }
  assert.equal(productionSelection.size, rotationSources.length, 'Toutes les grilles de rotation doivent rester atteignables en production.')

  console.log(`Catalogue v${catalog.version} : ${catalog.grids.length} grilles 7x8 stockées, ${playableSources.length} jouables dont ${playableSources.length - rotationSources.length} réservées au défi du jour ; les ${rotationSources.length} autres restent toutes atteignables en production (${rotationSources.length - horsLigneSources.length} des ombres, absentes du tirage hors ligne) ; indexation jusqu'à 55 validée.`)
} finally {
  await vite.close()
}
