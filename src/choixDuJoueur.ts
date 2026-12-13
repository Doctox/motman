import { CHOIX_DE_GRILLES, CHOIX_DU_JOUEUR_PAR_DEFAUT, type ChoixDeGrilles, type TypeDeGrille } from './grillesOmbres'

// ─────────────────────────────────────────────────────────────────────────────
// CE QUE LE JOUEUR A COCHÉ : « Définitions », « Ombres », ou les deux.
//
// Retenu sur l'appareil, envoyé avec chaque recherche et chaque invitation
// (src/matches.ts). La règle commune au serveur vit dans src/grillesOmbres.ts.
//
// FERMÉ TANT QUE LES GRILLES N'EXISTENT PAS. Le site part à chaque poussée sur
// main : sans cet interrupteur, les cases paraîtraient avant les grilles, et
// « Ombres » seules ne servirait que des définitions. Il s'ouvre dans le commit
// qui intègre le premier lot de grilles des ombres.
//
// OUVERT le 13/12/2026, avec le premier lot (243 grilles, catalogue v49).
// ─────────────────────────────────────────────────────────────────────────────

export const GRILLES_DES_OMBRES_OUVERTES = true

const CLE = 'motman-choix-grilles'

/** Ce que le joueur a coché la dernière fois ; les deux cases au premier lancement. */
export function choixDuJoueur(ouvertes = GRILLES_DES_OMBRES_OUVERTES): ChoixDeGrilles {
  if (!ouvertes) return 'definitions'
  try {
    const retenu = localStorage.getItem(CLE)
    if (CHOIX_DE_GRILLES.includes(retenu as ChoixDeGrilles)) return retenu as ChoixDeGrilles
  } catch {
    // Stockage privé indisponible : les deux cases, sans rien casser.
  }
  return CHOIX_DU_JOUEUR_PAR_DEFAUT
}

export function retenirChoixDuJoueur(choix: ChoixDeGrilles): void {
  try {
    localStorage.setItem(CLE, choix)
  } catch {
    // Sans stockage, le choix ne vaut que jusqu'à la fermeture de l'écran.
  }
}

/** Le choix après un appui sur une case. La dernière case cochée ne se décoche pas. */
export function basculer(choix: ChoixDeGrilles, type: TypeDeGrille): ChoixDeGrilles {
  if (choix === 'les-deux') return type === 'ombres' ? 'definitions' : 'ombres'
  if (choix === type) return choix
  return 'les-deux'
}
