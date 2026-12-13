import { useState } from 'react'
import { basculer, choixDuJoueur, GRILLES_DES_OMBRES_OUVERTES, retenirChoixDuJoueur } from '../choixDuJoueur'
import type { ChoixDeGrilles, TypeDeGrille } from '../grillesOmbres'

// ─────────────────────────────────────────────────────────────────────────────
// LES CASES « DÉFINITIONS » ET « OMBRES » (demandées le 13/12/2026).
//
// Avant une partie normale ou En chaîne, et avant d'inviter un ami : le joueur
// coche ce qu'il a envie de jouer, les grilles à définitions, les grilles des
// ombres, ou les deux pour un mélange. Une case reste toujours cochée : sans
// aucune, il n'y aurait rien à jouer.
//
// Sans coche (propriétaire, 13/12/2026 : « juste laisser le jeu de couleur ») :
// une case choisie est verte, une case laissée de côté reste pâle. Le lecteur
// d'écran, lui, entend « coché » ou « non coché » (`aria-checked`).
// ─────────────────────────────────────────────────────────────────────────────

const CASES: Array<{ type: TypeDeGrille; libelle: string; detail: string }> = [
  { type: 'definitions', libelle: 'Définitions', detail: 'Des mots et des dessins' },
  { type: 'ombres', libelle: 'Ombres', detail: 'Des images à deviner' },
]

export function ChoixDesGrilles({ ouvertes = GRILLES_DES_OMBRES_OUVERTES }: { ouvertes?: boolean }) {
  const [choix, setChoix] = useState<ChoixDeGrilles>(() => choixDuJoueur(ouvertes))
  if (!ouvertes) return null
  const changer = (type: TypeDeGrille) => {
    const suivant = basculer(choix, type)
    retenirChoixDuJoueur(suivant)
    setChoix(suivant)
  }
  return <div className="mm-choix-grilles" role="group" aria-label="Les grilles que tu veux jouer">
    {CASES.map(({ type, libelle, detail }) => {
      const coche = choix === 'les-deux' || choix === type
      return <button
        key={type}
        type="button"
        role="checkbox"
        aria-checked={coche}
        className={`${coche ? 'active' : ''} is-${type}`}
        onClick={() => changer(type)}
      >
        <strong>{libelle}</strong><small>{detail}</small>
      </button>
    })}
  </div>
}
