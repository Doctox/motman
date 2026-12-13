import { useState, type CSSProperties } from 'react'
import { assetUrl } from '../assetUrl'
import type { ClueImage } from '../generator'

// ─────────────────────────────────────────────────────────────────────────────
// L'IMAGE D'UNE DÉFINITION, et dans une grille des ombres, sa couleur qui monte.
//
// Le serveur envoie l'ombre du dessin, et pour une image qui se remplit, un calque
// avec les seuls morceaux de couleur sous la ligne (src/calqueDeCouleur.ts). Le
// calque se pose sur l'ombre. Quand la part grandit, la couleur monte du niveau
// d'avant au nouveau, UNE fois ; une image déjà remplie à l'ouverture de la partie
// s'affiche sans effet, et rien ne tourne en boucle sur le plateau (rappel du lag
// Android de novembre).
// ─────────────────────────────────────────────────────────────────────────────

type Montee = { depuis: number; jusqua: number; ombre: string | null }

/** Ce que l'image montre de couleur, en pour cent. */
export function partEnCouleur(image: ClueImage): number {
  if (image.ombre !== true) return 100
  return image.couleur ? Math.max(0, Math.min(100, image.remplissage ?? 0)) : 0
}

function mouvementsCoupes(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.motion === 'off'
}

export function ImageDeLaDefinition({ image }: { image: ClueImage }) {
  const part = partEnCouleur(image)
  const ombre = image.ombre === true ? image.asset : null
  // Ce qu'était l'image au rendu précédent : le seul moyen de savoir que sa couleur vient de monter.
  const [avant, setAvant] = useState<{ part: number; ombre: string | null }>({ part, ombre })
  const [montee, setMontee] = useState<Montee | null>(null)
  if (avant.part !== part || (ombre !== null && avant.ombre !== ombre)) {
    if (part > avant.part && !mouvementsCoupes()) setMontee({ depuis: avant.part, jusqua: part, ombre: ombre ?? avant.ombre })
    setAvant({ part, ombre: ombre ?? avant.ombre })
  }
  const enMontee = montee && montee.jusqua === part ? montee : null
  const finie = () => setMontee(null)
  const style = enMontee ? { '--depuis': `${100 - enMontee.depuis}%`, '--jusqua': `${100 - enMontee.jusqua}%` } as CSSProperties : undefined

  if (part >= 100) {
    // Remplie à l'instant : l'ombre reste dessous le temps que la couleur finisse de monter.
    if (enMontee?.ombre) {
      return <>
        <img className="clue-image is-ombre" src={assetUrl(enMontee.ombre)} alt="" aria-hidden="true" />
        <img key="pleine" className="clue-image clue-image-couleur se-remplit est-pleine" style={style} src={assetUrl(image.asset)} alt={image.alt} onAnimationEnd={finie} />
      </>
    }
    return <img className="clue-image" src={assetUrl(image.asset)} alt={image.alt} />
  }
  return <>
    <img className="clue-image is-ombre" src={assetUrl(image.asset)} alt={image.alt} />
    {image.couleur
      ? <img key={`couleur-${part}`} className={`clue-image clue-image-couleur${enMontee ? ' se-remplit' : ''}`} style={style} src={assetUrl(image.couleur)} alt="" aria-hidden="true" onAnimationEnd={finie} />
      : null}
  </>
}
