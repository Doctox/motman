// ─────────────────────────────────────────────────────────────────────────────
// LES GRILLES DES OMBRES (décidées le 13/12/2026 par le propriétaire).
//
// Des grilles où chaque définition est une image montrée en OMBRE. À chaque
// tour, une image au hasard retrouve ses couleurs. Ce n'est pas un mode : ce
// sont des grilles parmi les autres, marquées `ombres: true` au catalogue
// (identifiants `ombres-7x8-…`), sans thème et sans réserve du défi.
//
// CE QUE LE JOUEUR CHOISIT. Avant une partie normale ou En chaîne, deux cases :
// « Ombres » et « Définitions ». Une seule, ou les deux pour un mélange. Deux
// joueurs ne jouent ensemble que si leurs choix se recoupent, et la grille se
// tire dans ce qu'ils ont en commun.
//
// OÙ ELLES NE VONT PAS. Ni en classée, ni dans les parties à thème, ni hors
// ligne. Le défi du jour en prend une le mercredi et le dimanche, choisie
// d'avance au calendrier.
//
// POURQUOI CE MODULE N'IMPORTE RIEN. La règle est lue par le serveur
// (`chooseGrid`), le client et les scripts `.mjs` du catalogue
// (`scripts/lib/importTs.mjs`) : une seule source, comme `dailyThemes.ts`.
// ─────────────────────────────────────────────────────────────────────────────

export type TypeDeGrille = 'definitions' | 'ombres'

/** Ce que le joueur a coché : une case, l'autre, ou les deux. */
export type ChoixDeGrilles = TypeDeGrille | 'les-deux'

export const CHOIX_DE_GRILLES: readonly ChoixDeGrilles[] = ['definitions', 'ombres', 'les-deux']

/**
 * Sans choix lisible, le SERVEUR ne sert que des définitions : un client d'avant
 * les ombres ne saurait pas les montrer. Le client, lui, coche les deux cases
 * d'office (`CHOIX_DU_JOUEUR_PAR_DEFAUT`).
 */
export const CHOIX_DU_SERVEUR_PAR_DEFAUT: ChoixDeGrilles = 'definitions'
export const CHOIX_DU_JOUEUR_PAR_DEFAUT: ChoixDeGrilles = 'les-deux'

/**
 * Les deux cases cochées : la part des parties sur une grille des ombres. Le
 * propriétaire voulait « entre un tiers et la moitié » (13/12/2026). Sans cette
 * part fixe, le tirage « la moins jouée d'abord » sortirait les grilles neuves
 * des ombres à presque chaque partie.
 */
export const PART_DES_OMBRES_EN_POURCENT = 40

export function estGrilleOmbres(grille: { ombres?: boolean }): boolean {
  return grille.ombres === true
}

export function typeDeLaGrille(grille: { ombres?: boolean }): TypeDeGrille {
  return estGrilleOmbres(grille) ? 'ombres' : 'definitions'
}

export function lireChoixDeGrilles(valeur: unknown): ChoixDeGrilles {
  return CHOIX_DE_GRILLES.includes(valeur as ChoixDeGrilles) ? valeur as ChoixDeGrilles : CHOIX_DU_SERVEUR_PAR_DEFAUT
}

export function choixAccepte(choix: ChoixDeGrilles, type: TypeDeGrille): boolean {
  return choix === 'les-deux' || choix === type
}

/** Ce que deux joueurs ont en commun, ou `null` : ils ne jouent pas ensemble. */
export function choixCommun(premier: ChoixDeGrilles, second: ChoixDeGrilles): ChoixDeGrilles | null {
  if (premier === 'les-deux') return second
  if (second === 'les-deux') return premier
  return premier === second ? premier : null
}

/**
 * Le type de la prochaine grille. `graine` est un entier déjà haché par
 * l'appelant (`fnv1a`) : la même graine donne toujours le même type.
 */
export function typeTire(choix: ChoixDeGrilles, graine: number): TypeDeGrille {
  if (choix !== 'les-deux') return choix
  return Math.abs(graine) % 100 < PART_DES_OMBRES_EN_POURCENT ? 'ombres' : 'definitions'
}

/**
 * Les grilles où tirer pour ce choix. Si le type tiré n'a aucune grille (les
 * ombres avant leur arrivée au catalogue, par exemple), on prend l'autre : le
 * joueur a toujours une grille.
 */
export function grillesPourLeChoix<T extends { ombres?: boolean }>(grilles: readonly T[], choix: ChoixDeGrilles, graine: number): T[] {
  const type = typeTire(choix, graine)
  const voulues = grilles.filter(grille => typeDeLaGrille(grille) === type)
  return voulues.length ? voulues : grilles.filter(grille => typeDeLaGrille(grille) !== type)
}

/** Hors ligne et en classée : les définitions seules. */
export function grillesADefinitions<T extends { ombres?: boolean }>(grilles: readonly T[]): T[] {
  return grilles.filter(grille => !estGrilleOmbres(grille))
}
