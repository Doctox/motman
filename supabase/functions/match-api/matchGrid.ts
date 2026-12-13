// Grilles et chevalets — dérivations PURES, sans accès à la base.
//
// Extrait d'`index.ts` avec la mécanique de tour (`matchTurns.ts`) : ces
// fonctions ne touchent ni au réseau ni à PostgreSQL, elles transforment une
// grille de catalogue en grille de règles et gèrent le sac de lettres. Les
// laisser au milieu du routeur HTTP les rendait inatteignables depuis un banc
// d'essai — le fichier démarre un serveur à l'import.
//
// Rien n'a été réécrit : le corps est celui d'`index.ts`, déplacé tel quel.

import { drawRackFromBag, prepareFinalSprintRacks, type GameRuleGrid, type GameRuleWord } from '../../../src/gameRules.ts'
import { fnv1a } from '../../../src/hachage.ts'
import { publicClueImage, publicClueText } from '../../../src/publicClue.ts'
import type { CatalogGrid, CatalogWord, State } from './matchModel.ts'

export function dimensions(grid: CatalogGrid) {
  const columns = grid.columns
  const rows = grid.rows
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns <= 0 || rows <= 0) throw new Error(`Dimensions invalides pour ${grid.id}`)
  return { columns, rows }
}

/**
 * Cases d'un mot, vérifiées comme de VRAIES paires (ligne, colonne).
 *
 * `CatalogWord` décrit un blob JSON lu dans `server_grid_catalog` : le type est
 * une affirmation sur des données stockées, pas une garantie du compilateur. Il
 * annonçait `number[][]`, ce qui n'exclut ni une case à un seul élément ni une
 * case à trois — alors que tout le code alentour déstructure `[row, col]`. Une
 * grille mal formée ne serait pas rejetée : elle produirait un `col` valant
 * `undefined`, un index `NaN`, et une case de solution silencieusement absente.
 *
 * On valide donc ici, exactement comme `dimensions()` valide déjà les
 * dimensions de la même grille, et on rend le tuple que `GameRuleWord` attend.
 * Mieux vaut une grille refusée à la création du match qu'une grille
 * insoluble découverte par le joueur.
 */
export function wordCells(word: CatalogWord, gridId: string): readonly (readonly [number, number])[] {
  if (word.cells.length !== word.answer.length) {
    // Une case en trop ou en moins et la grille ne se termine jamais : la case
    // orpheline n'entre dans aucune lettre attendue, ou `answer[offset]` vaut
    // `undefined` et la case sort du compte (relevé le 20/09/2026).
    throw new Error(`Mot mal formé dans ${gridId} (« ${word.answer} ») : ${word.cells.length} cases pour ${word.answer.length} lettres`)
  }
  return word.cells.map(cell => {
    if (cell.length !== 2 || !Number.isInteger(cell[0]) || !Number.isInteger(cell[1])) {
      throw new Error(`Case invalide dans ${gridId} (mot « ${word.answer} ») : ${JSON.stringify(cell)}`)
    }
    return [cell[0], cell[1]] as const
  })
}

/**
 * L'index de la case de DÉFINITION d'un mot, vérifié.
 *
 * `wordCells` validait les cases à remplir, jamais `clueCell` : une coordonnée
 * à un seul élément ou hors grille donnait un index `NaN`, donc un accès à
 * `undefined.entries` — un 500 sur `match`, `state` ET `history-grid`, et la
 * partie définitivement bloquée pour les deux joueurs. Une définition posée sur
 * une case à remplir ne plantait pas mais disparaissait de l'écran, rendant le
 * mot injouable : elle est refusée ici aussi (20/09/2026).
 */
export function clueCellIndex(word: CatalogWord, gridId: string, columns: number, rows: number): number {
  const cell = word.clueCell
  if (!Array.isArray(cell) || cell.length !== 2 || !Number.isInteger(cell[0]) || !Number.isInteger(cell[1])) {
    throw new Error(`Case de définition invalide dans ${gridId} (mot « ${word.answer} ») : ${JSON.stringify(cell)}`)
  }
  const [row, col] = cell
  if (row < 0 || col < 0 || row >= rows || col >= columns) {
    throw new Error(`Case de définition hors grille dans ${gridId} (mot « ${word.answer} ») : ${JSON.stringify(cell)}`)
  }
  return row * columns + col
}

export function ruleGrid(grid: CatalogGrid): GameRuleGrid {
  const { columns, rows } = dimensions(grid)
  const cells: Array<{ kind: string; solution?: string }> = Array.from({ length: columns * rows }, () => ({ kind: 'clue' }))
  const wordsCells = grid.words.map(word => wordCells(word, grid.id))
  grid.words.forEach((word, index) => {
    wordsCells[index].forEach(([row, col], offset) => { cells[row * columns + col] = { kind: 'letter', solution: word.answer[offset] } })
  })
  const words: GameRuleWord[] = grid.words.map((word, index) => ({
    id: word.wordId ?? `${grid.id}:word:${index}`, answer: word.answer, direction: word.direction, cells: wordsCells[index],
  }))
  return { columns, rows, cells, words }
}

/** Ce qu'une image regagne de couleur à chaque tour, en pour cent (décidé le 13/12/2026). */
export const REMPLISSAGE_PAR_TOUR = 20

/**
 * GRILLES DES OMBRES (13/12/2026) : combien chaque image a repris de couleur, en pour cent.
 *
 * À chaque tour, quel que soit le joueur qui l'a joué, une image de plus commence à se
 * remplir depuis le bas, et celles déjà commencées gagnent 20 % : chacune est en couleur
 * cinq tours après avoir commencé. L'ordre est tiré de la partie : le même pour les deux
 * joueurs, et pas celui de la grille. Un mot trouvé se montre en couleur tout de suite :
 * ses lettres sont déjà sur le plateau. Toutes, une fois la partie finie. Une image
 * absente de la liste est encore toute en ombre.
 */
export function remplissageDesImages(grid: CatalogGrid, partie: { id: string; turnNumber: number; finie: boolean; board: State['board'] }): ReadonlyMap<string, number> | 'tout' {
  if (partie.finie) return 'tout'
  const { columns, words } = ruleGrid(grid)
  // `ruleGrid` donne toujours au mot l'identifiant que `publicGrid` envoie.
  const ids = words.map(mot => String(mot.id))
  const ordre = [...ids].sort((gauche, droite) => (fnv1a(`${partie.id}:ombre:${gauche}`) - fnv1a(`${partie.id}:ombre:${droite}`)) || (gauche < droite ? -1 : 1))
  const remplissage = new Map<string, number>()
  ordre.forEach((id, rang) => {
    const part = Math.min(100, REMPLISSAGE_PAR_TOUR * (partie.turnNumber - 1 - rang))
    if (part > 0) remplissage.set(id, part)
  })
  words.forEach((mot, rang) => { if (mot.cells?.every(([row, col]) => partie.board[String(row * columns + col)])) remplissage.set(ids[rang], 100) })
  return remplissage
}

/**
 * Ce qui change la grille publique d'une partie des ombres : le téléphone qui a cette clé
 * a la bonne. Les parts ne font que croître : leur somme change dès que l'une change.
 */
export function cleDeGrille(grid: CatalogGrid, remplissage: ReadonlyMap<string, number> | 'tout'): string {
  return `${grid.id}:${remplissage === 'tout' ? 'tout' : [...remplissage.values()].reduce((somme, part) => somme + part, 0)}`
}

/**
 * La grille telle que le téléphone la voit : sans solutions. Une grille des ombres
 * n'envoie que l'ombre des images absentes de `remplissage` — par défaut, toutes : un
 * appel qui l'oublierait ne laisse rien fuir. Une image en train de se remplir envoie
 * son ombre et les seuls morceaux de couleur sous la ligne (src/calqueDeCouleur.ts).
 */
export function publicGrid(grid: CatalogGrid, remplissage: ReadonlyMap<string, number> | 'tout' = new Map()) {
  const { columns, rows } = dimensions(grid)
  const ombres = grid.ombres === true
  const cells: Array<Record<string, unknown>> = Array.from({ length: columns * rows }, () => ({ kind: 'clue', entries: [] }))
  const clueIndexes = new Set(grid.clueCells.map(([row, col]) => row * columns + col))
  // Les cases noires des grilles à thème : sans cette ligne, elles devenaient
  // des cases à remplir rattachées à aucun mot, et la grille ne se finissait pas.
  const blockedIndexes = new Set((grid.blockedCells ?? []).map(([row, col]) => row * columns + col))
  for (let index = 0; index < cells.length; index += 1) {
    if (blockedIndexes.has(index)) cells[index] = { kind: 'blocked' }
    else if (!clueIndexes.has(index)) cells[index] = { kind: 'letter', solution: '', wordIds: [] }
  }
  const words = grid.words.map((word, index) => {
    const id = word.wordId ?? `${grid.id}:word:${index}`
    const clueIndex = clueCellIndex(word, grid.id, columns, rows)
    const clue = cells[clueIndex]
    if (clue.kind !== 'clue') {
      throw new Error(`Case de définition occupée dans ${grid.id} (mot « ${word.answer} ») : ${JSON.stringify(word.clueCell)}`)
    }
    const entries = Array.isArray(clue.entries) ? clue.entries as unknown[] : []
    // Le dessin et une description sans la réponse, rien d'autre (src/publicClue.ts).
    const part = !ombres || remplissage === 'tout' ? 100 : (remplissage.get(id) ?? 0)
    const image = publicClueImage(word.image, word.answer, part < 100, part)
    const text = publicClueText(word)
    entries.push({ text, image, direction: word.direction, arrow: word.arrow ?? (word.direction === 'across' ? 'right' : 'down'), wordId: id })
    clue.entries = entries
    // `wordCells` vérifie les coordonnées ET qu'il y a autant de cases que de
    // lettres : la grille publique se construisait, elle, sur `word.cells` brut.
    const cases = wordCells(word, grid.id)
    for (const [row, col] of cases) {
      const cell = cells[row * columns + col]
      const wordIds = Array.isArray(cell.wordIds) ? cell.wordIds as string[] : []
      wordIds.push(id); cell.wordIds = wordIds
    }
    const [row, col] = cases[0]
    return { id, answer: '•'.repeat(word.answer.length), clue: text, image, difficulty: 1, theme: 'catalogue', row, col, direction: word.direction, length: word.answer.length }
  })
  return { id: grid.id, columns, rows, difficulty: 'normal', cells, words, seed: fnv1a(grid.id), version: 'supabase-v1', validation: { valid: true, errors: [], score: 100 }, ...(ombres ? { ombres: true } : {}) }
}

export function neededLetters(grid: GameRuleGrid, board: State['board']): string[] {
  return grid.cells.flatMap((cell, index) => cell.kind === 'letter' && !board[String(index)] && cell.solution ? [cell.solution] : [])
}

export function ensureSharedLetterBag(grid: GameRuleGrid, state: State): boolean {
  if (Array.isArray(state.letterBag)) return false
  const available = neededLetters(grid, state.board)
  const normalizedRacks: Record<string, string[]> = { ...state.racks }

  for (const playerId of state.playerIds) {
    normalizedRacks[playerId] = (state.racks[playerId] ?? []).filter(letter => {
      const index = available.indexOf(letter)
      if (index < 0) return false
      available.splice(index, 1)
      return true
    })
  }

  state.racks = normalizedRacks
  state.letterBag = available
  for (const playerId of state.playerIds) state.racks[playerId] = refill(grid, state, playerId, state.racks[playerId] ?? [])
  return true
}

export function refill(grid: GameRuleGrid, state: State, playerId: string, current: string[], avoid: Iterable<string> = []): string[] {
  ensureSharedLetterBag(grid, state)
  const drawn = drawRackFromBag({
    letterBag: state.letterBag ?? [], currentLetters: current, avoidLetters: avoid,
    chooseIndex: (pool, position) => fnv1a(`${playerId}:${Object.keys(state.board).length}:${position}:${pool.join('')}`) % pool.length,
  })
  state.letterBag = drawn.letterBag
  return drawn.rack
}

export function ensureFinalSprintRacks(grid: GameRuleGrid, state: State): boolean {
  const finale = prepareFinalSprintRacks({
    remainingLetters: neededLetters(grid, state.board),
    playerIds: state.playerIds,
    racks: state.racks,
  })
  if (!finale.active) return false
  const bagChanged = (state.letterBag?.length ?? 0) > 0
  state.racks = finale.racks
  state.letterBag = []
  return finale.changed || bagChanged
}
