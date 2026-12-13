import { useState } from 'react'
import { assetUrl } from '../assetUrl'
import type { ClueImage } from '../generator'

// ─────────────────────────────────────────────────────────────────────────────
// L'IMAGE D'UNE DÉFINITION, et dans une grille des ombres, son retour en couleur.
//
// Le serveur envoie l'ombre du dessin, puis le dessin en couleur au tour où il se
// révèle (match-api/matchGrid.ts). Ce passage-là se joue UNE fois, en fondu : une
// image déjà en couleur à l'ouverture de la partie s'affiche sans effet, et aucune
// animation ne tourne en boucle sur le plateau (rappel du lag Android de novembre).
// ─────────────────────────────────────────────────────────────────────────────

export function ImageDeLaDefinition({ image }: { image: ClueImage }) {
  const enOmbre = image.ombre === true
  // Ce qu'était l'image au rendu précédent : le seul moyen de savoir qu'elle vient de se révéler.
  const [etaitEnOmbre, setEtaitEnOmbre] = useState(enOmbre)
  const [revelee, setRevelee] = useState(false)
  if (etaitEnOmbre !== enOmbre) {
    setEtaitEnOmbre(enOmbre)
    if (etaitEnOmbre && !enOmbre) setRevelee(true)
  }
  return <img
    key={enOmbre ? 'ombre' : 'couleur'}
    className={`clue-image${enOmbre ? ' is-ombre' : ''}${revelee && !enOmbre ? ' se-revele' : ''}`}
    src={assetUrl(image.asset)}
    alt={image.alt}
  />
}
