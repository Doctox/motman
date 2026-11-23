import { jouableEnLecture } from '../../../src/gameRules.ts'
import type { MatchRow } from './matchModel.ts'

// ─────────────────────────────────────────────────────────────────────────────
// LE PREMIER GESTE COUPE LA LECTURE (23/11/2026, règle du propriétaire).
//
// Une partie en temps limité s'ouvre sur 30 s de lecture (FIRST_TURN_READING_MS) :
// `turn_started_at` est dans le futur, et le tour n°1 ne court pour personne. Le
// joueur dont c'est le tour peut maintenant y jouer (`jouableEnLecture`,
// src/gameRules.ts), et son premier geste arrête la lecture : le tour commence À
// CET INSTANT, avec sa durée entière (45 s, ou 30 s En chaîne). Personne n'y gagne
// de temps, d'où une règle valable partout, classée et En chaîne comprises.
//
// Les gestes : l'action `commencer`, que l'écran envoie à la première lettre posée ;
// et tout indice, mélange, validation ou lettre de chaîne arrivé pendant la lecture.
//
// Effet de bord voulu : une partie contre l'automate dont la lecture est coupée
// n'est plus « en lecture » (`private.partie_auto_en_lecture`, `turn_started_at`
// passé) : elle est lancée, et ne cède plus sa place à un humain qui arrive.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Coupe la lecture si `joueurId` fait son premier geste pendant celle-ci. Modifie
 * la ligne en mémoire (à persister par l'appelant) et dit si elle a changé.
 */
export function couperLaLecture(row: MatchRow, joueurId: string, instant: number): boolean {
  if (row.status !== 'active' || row.paused_at || row.current_player_id !== joueurId) return false
  if (!jouableEnLecture({ pace: row.pace, turnNumber: row.turn_number })) return false
  const debut = Date.parse(row.turn_started_at)
  const fin = Date.parse(row.turn_ends_at)
  if (!(instant < debut) || !(fin > debut)) return false
  row.turn_started_at = new Date(instant).toISOString()
  row.turn_ends_at = new Date(instant + (fin - debut)).toISOString()
  row.state.lectureCoupee = { avant: row.updated_at }
  return true
}

/** Les actions qui sont un geste du joueur. L'envoi automatique de fin de tour n'en est pas un. */
export function estUnGeste(action: string, automatique: boolean): boolean {
  return action === 'commencer' || action === 'hint' || action === 'reroll' || (action === 'turn' && !automatique)
}

/**
 * La version de la partie que connaît le téléphone vaut-elle la ligne ?
 *
 * Oui si c'est la même. Oui aussi si seule la coupure de la lecture est passée
 * depuis : la réponse à `commencer` peut arriver APRÈS un indice ou une validation
 * partis juste derrière la première lettre. Au tour n°1, le joueur au trait est le
 * seul à pouvoir changer la partie : rien d'autre n'a pu bouger entre-temps.
 */
export function versionConnue(row: Pick<MatchRow, 'updated_at' | 'turn_number' | 'current_player_id' | 'state'>, joueurId: string, connue: string): boolean {
  if (connue === row.updated_at) return true
  return row.turn_number === 1 && row.current_player_id === joueurId && row.state.lectureCoupee?.avant === connue
}
