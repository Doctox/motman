import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { assainirDessin } from './lib/dessinsIndices.mjs'

const sourcePath = resolve('src/data/editorial.blacklist.json')
const targetPath = resolve('src/data/runtime.catalog-policy.json')
const catalogSourcePath = resolve('src/data/grid.catalog.json')
const catalogTargetPath = resolve('src/data/runtime.grid.catalog.json')
const source = JSON.parse(readFileSync(sourcePath, 'utf8'))
const runtime = {
  version: source.version,
  quarantinedGridIds: source.quarantinedGridIds ?? [],
  rejectedPairs: (source.rejectedPairs ?? []).map(({ answer, clue }) => `${answer}\u0000${clue}`),
}

writeFileSync(targetPath, `${JSON.stringify(runtime)}\n`, 'utf8')
console.log(`Politique runtime : ${runtime.quarantinedGridIds.length} grilles, ${runtime.rejectedPairs.length} couples.`)

// Le catalogue source porte les solutions : il vit dans l'atelier privé
// (scripts/atelier.mjs), absent de la CI, des forks et des worktrees. Sans lui,
// la projection n'est pas régénérée ; le code se rabat sur la fixture.
if (!existsSync(catalogSourcePath)) {
  console.log('Catalogue runtime : source absente (pas d’atelier ici), projection non régénérée.')
  process.exit(0)
}
const catalog = JSON.parse(readFileSync(catalogSourcePath, 'utf8'))
// Le thème arrive de l'Éditeur sous forme d'objet (`{ id, label, … }`) ; le jeu
// n'en garde que le nom affiché au joueur.
const themeLabel = theme => (typeof theme === 'string' ? theme : theme?.label) || null
const runtimeCatalog = {
  version: catalog.version,
  grids: catalog.grids.map(grid => ({
    id: grid.id,
    ...(grid.size ? { size: grid.size } : {}),
    ...(grid.columns ? { columns: grid.columns } : {}),
    ...(grid.rows ? { rows: grid.rows } : {}),
    clueCells: grid.clueCells,
    // Cases noires, thème et réserve du défi : cette projection ne recopiait
    // qu'une liste fixe de champs. Une grille à thème y perdait ses cases
    // noires (devenues des lettres à remplir) et sa réserve (elle serait
    // entrée dans le tirage des parties normales). Absents des grilles
    // ordinaires : leur projection reste identique à l'octet près.
    ...(grid.blockedCells?.length ? { blockedCells: grid.blockedCells } : {}),
    ...(themeLabel(grid.theme) ? { theme: themeLabel(grid.theme) } : {}),
    ...(grid.dailyOnly === true ? { dailyOnly: true } : {}),
    // Grille des ombres (src/grillesOmbres.ts) : sans ce drapeau, ni le serveur ni le
    // client ne la reconnaîtraient, et ses images se montreraient en couleur d'emblée.
    ...(grid.ombres === true ? { ombres: true } : {}),
    words: grid.words.map(word => ({
      wordId: word.wordId,
      answer: word.answer,
      clue: word.clue,
      // Le dessin part ASSAINI (scripts/lib/dessinsIndices.mjs) : sans son
      // `<title>`, qui écrivait parfois la réponse, et avec des octets qui ne
      // correspondent plus aux anciennes copies publiées. Le catalogue source,
      // privé, garde le dessin d'origine.
      ...(word.image ? { image: { ...word.image, asset: assainirDessin(word.image.asset) } } : {}),
      direction: word.direction,
      arrow: word.arrow,
      clueCell: word.clueCell,
      cells: word.cells,
    })),
  })),
}
writeFileSync(catalogTargetPath, `${JSON.stringify(runtimeCatalog)}\n`, 'utf8')
console.log(`Catalogue runtime : ${runtimeCatalog.grids.length} grilles.`)
