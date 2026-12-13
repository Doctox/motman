import { useState, type CSSProperties } from 'react'
import ananas from './apercu-ombres/ananas.svg'
import fusee from './apercu-ombres/fusee.svg'
import girafe from './apercu-ombres/girafe.svg'
import papillon from './apercu-ombres/papillon.svg'

// ─────────────────────────────────────────────────────────────────────────────
// LA BANDE-ANNONCE DES GRILLES DES OMBRES, dans le message de nouveauté qui les
// annonce. Demandée par le propriétaire le 13/12/2026 : « un genre de trailer en
// msg ».
//
// Quatre dessins partent en ombre noire, puis reprennent leurs couleurs l'un
// après l'autre, dans le désordre, comme dans les grilles à venir. L'animation
// se joue UNE fois, à l'ouverture du message, et s'arrête : jamais de filtre
// animé sans fin (le GPU d'Android, 25/10/2026). Un appui la rejoue.
//
// Les dessins sont des Twemoji (CC BY 4.0), déjà crédités dans les mentions
// légales. Aucun n'est un mot montré dans une vidéo du Community Manager.
// ─────────────────────────────────────────────────────────────────────────────

const DESSINS = [girafe, papillon, ananas, fusee]
/** Rang de retour de la couleur de chaque dessin : pas de gauche à droite. */
const ORDRE = [2, 0, 3, 1]

export function ApercuOmbres() {
  const [tour, setTour] = useState(0)
  return <button
    // Une nouvelle clé recrée la bande : l'animation repart de zéro.
    key={tour}
    type="button"
    className="mm-apercu-ombres"
    aria-label="Aperçu : quatre ombres reprennent leurs couleurs, une à une. Touche pour revoir."
    onClick={() => setTour(courant => courant + 1)}
  >
    {DESSINS.map((dessin, index) => <span key={dessin} style={{ '--ordre': ORDRE[index] } as CSSProperties}>
      <img src={dessin} alt="" draggable={false} />
    </span>)}
  </button>
}
