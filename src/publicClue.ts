// ─────────────────────────────────────────────────────────────────────────────
// CE QUE LE TÉLÉPHONE A LE DROIT DE VOIR D'UNE DÉFINITION.
//
// `publicGrid` (match-api, et le serveur local de test) envoyait le bloc image
// du catalogue EN ENTIER. Or ce bloc est un dossier de fabrication : `concept`
// (« Age » pour AGE), `emoji`, `sourceAsset` (« fer-a-repasser.svg »),
// `sourceUrl`… et, jusqu'en juillet, la réponse dans `clue` et `alt`. Relevé le
// 15/09/2026 : sur 200 mots illustrés, 186 portaient leur réponse dans
// `concept`, 85 dans le nom du fichier, 19 dans `alt` — lisibles dans la réponse
// réseau ou l'inspecteur, ce qui contournait tout l'anti-triche.
//
// Règle : on n'envoie que ce que le jeu affiche — le dessin et sa description —
// et une description qui contiendrait la réponse est remplacée par un libellé
// neutre. Un mot illustré n'envoie aucun texte. Ainsi un catalogue futur peut
// bien réintroduire un champ bavard : il ne quittera plus le serveur.
// ─────────────────────────────────────────────────────────────────────────────

import { calqueDeCouleur } from './calqueDeCouleur.ts'

export const ALT_NEUTRE = 'Définition en image'

/** Lettres seules, sans accents ni casse : « Porte d’entrée » → PORTEDENTREE. */
export function lettresSeules(texte: string): string {
  return texte.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '')
}

/** La réponse se lit-elle dans ce texte ? Au-dessous de 3 lettres, tout texte en contient une. */
export function contientReponse(texte: string, reponse: string): boolean {
  const cherche = lettresSeules(reponse)
  return cherche.length >= 3 && lettresSeules(texte).includes(cherche)
}

// ─────────────────────────────────────────────────────────────────────────────
// LE DESSIN LUI-MÊME (22/10/2026, code U6 du grand tour).
//
// Le dessin partait TEL QUEL. Un SVG est du texte : `aria-label`, `<title>`,
// `<desc>`, commentaires, métadonnées d'un logiciel de dessin, identifiants…
// Relevé par l'audit de sécurité : un dessin du défi du 28/12/2026 portait sa
// réponse dans un `aria-label`, lisible dans la réponse réseau ce jour-là.
//
// On retire ce qui ne se voit pas — commentaires, `title`, `desc`, métadonnées,
// attributs `aria-*` et `title=` —, les textes (`<text>`, `<tspan>`) qui disent
// la réponse, et on RENOMME les `id` et `class` qui la contiennent, références
// comprises (`url(#…)`, `href="#…"`, `.classe` d'une feuille interne) : un id
// sert souvent à un dégradé, le supprimer abîmerait le dessin. On ne cherche
// pas la réponse dans le SVG brut : « CAP » se lit dans `stroke-linecap`.
// ─────────────────────────────────────────────────────────────────────────────

const PREFIXE_SVG = /^data:image\/svg\+xml(;[^,]*)?,/i

function decoderBase64(donnees: string): string {
  const binaire = atob(donnees)
  return new TextDecoder().decode(Uint8Array.from(binaire, caractere => caractere.charCodeAt(0)))
}

function encoderBase64(texte: string): string {
  let binaire = ''
  for (const octet of new TextEncoder().encode(texte)) binaire += String.fromCharCode(octet)
  return btoa(binaire)
}

function echapperRegex(texte: string): string {
  return texte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Le SVG débarrassé de tout ce qui pourrait dire la réponse sans se voir. */
export function nettoyerSvg(svg: string, reponse: string): string {
  let propre = svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(title|desc|metadata)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(title|desc|metadata)\b[^>]*\/>/gi, '')
    .replace(/\s(?:aria-[\w-]+|title)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/<(text|tspan)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (bloc, _balise, contenu: string) => (
      contientReponse(contenu.replace(/<[^>]*>/g, ''), reponse) ? '' : bloc
    ))

  // Les identifiants et classes qui contiennent la réponse : renommés partout.
  const nomsBavards = new Set<string>()
  for (const [, valeur] of propre.matchAll(/\s(?:id|class)\s*=\s*"([^"]*)"/gi)) {
    for (const nom of valeur.split(/\s+/)) if (nom && contientReponse(nom, reponse)) nomsBavards.add(nom)
  }
  let numero = 0
  for (const nom of nomsBavards) {
    numero += 1
    propre = propre.replace(new RegExp(`(?<![\\w-])${echapperRegex(nom)}(?![\\w-])`, 'g'), `motman-d${numero}`)
  }
  return propre
}

/** Un dessin `data:image/svg+xml` nettoyé, dans le même encodage. Tout autre format passe tel quel. */
export function dessinPublic(asset: string, reponse: string): string {
  const entete = PREFIXE_SVG.exec(asset)
  if (!entete) return asset
  const base64 = /;base64/i.test(entete[1] ?? '')
  const donnees = asset.slice(entete[0].length)
  try {
    const svg = base64 ? decoderBase64(donnees) : decodeURIComponent(donnees)
    const propre = nettoyerSvg(svg, reponse)
    if (propre === svg) return asset
    return `${entete[0]}${base64 ? encoderBase64(propre) : encodeURIComponent(propre)}`
  } catch {
    // Illisible : on ne l'envoie pas plutôt que d'envoyer on ne sait quoi.
    return ''
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// L'OMBRE D'UN DESSIN (grilles des ombres, 13/12/2026).
//
// Une ombre ne peut pas être un filtre CSS posé sur le dessin en couleur : le
// dessin partirait quand même, lisible dans la réponse réseau, et sa description
// avec. Le serveur envoie donc un AUTRE dessin, où chaque couleur devient l'encre
// de l'ombre, et une description qui ne dit rien. La couleur ne quitte le serveur
// que par morceaux, à mesure que l'image se remplit (match-api/matchGrid.ts,
// `remplissageDesImages`, et src/calqueDeCouleur.ts).
//
// Les masques restent tels quels : ils se lisent à la luminance, les noircir
// effacerait ce qu'ils découpent. Une image matricielle glissée dans le SVG est
// retirée : elle garderait ses couleurs.
// ─────────────────────────────────────────────────────────────────────────────

export const ENCRE_DES_OMBRES = '#1f2a25'
export const ALT_DE_L_OMBRE = 'Une ombre à deviner'

const COULEURS = 'fill|stroke|stop-color|flood-color|lighting-color|color'
const OPACITES = 'opacity|fill-opacity|stroke-opacity|stop-opacity'

function enEncre(valeur: string): string {
  const nette = valeur.trim().toLowerCase()
  return nette === 'none' || nette === 'transparent' ? valeur : ENCRE_DES_OMBRES
}

/** Une ombre est pleine : un calque à demi transparent laisserait voir le dessin intérieur. */
function plein(valeur: string): string {
  return Number.parseFloat(valeur) > 0 ? '1' : valeur
}

/** Le SVG dont chaque couleur est devenue l'encre de l'ombre. */
export function ombrerSvg(svg: string): string {
  const masques: string[] = []
  return svg
    .replace(/<mask\b[\s\S]*?<\/mask\s*>/gi, bloc => `\u0000${masques.push(bloc) - 1}\u0000`)
    .replace(/<image\b[^>]*\/>|<image\b[^>]*>[\s\S]*?<\/image\s*>/gi, '')
    .replace(new RegExp(`(\\s(?:${COULEURS}))\\s*=\\s*(["'])(.*?)\\2`, 'gi'), (_bloc, nom: string, guillemet: string, valeur: string) => `${nom}=${guillemet}${enEncre(valeur)}${guillemet}`)
    .replace(new RegExp(`(\\s(?:${OPACITES}))\\s*=\\s*(["'])(.*?)\\2`, 'gi'), (_bloc, nom: string, guillemet: string, valeur: string) => `${nom}=${guillemet}${plein(valeur)}${guillemet}`)
    .replace(new RegExp(`((?:^|[;{\\s"'])(?:${COULEURS})\\s*:\\s*)([^;}"'<]+)`, 'gi'), (_bloc, debut: string, valeur: string) => `${debut}${enEncre(valeur)}`)
    .replace(new RegExp(`((?:^|[;{\\s"'])(?:${OPACITES})\\s*:\\s*)([^;}"'<]+)`, 'gi'), (_bloc, debut: string, valeur: string) => `${debut}${plein(valeur)}`)
    // Un tracé sans couleur est noir par défaut : l'encre, plutôt, sur la racine.
    .replace(/<svg\b([^>]*?)(\/?)>/i, (balise, attributs: string, fin: string) => /\sfill\s*=/i.test(attributs) ? balise : `<svg${attributs} fill="${ENCRE_DES_OMBRES}"${fin}>`)
    .replace(/\u0000(\d+)\u0000/g, (_bloc, rang: string) => masques[Number(rang)])
}

/** L'ombre d'un dessin `data:image/svg+xml`, nettoyé comme `dessinPublic`. Rien pour un autre format : sa couleur partirait. */
export function dessinEnOmbre(asset: string, reponse: string): string {
  const entete = PREFIXE_SVG.exec(asset)
  if (!entete) return ''
  const base64 = /;base64/i.test(entete[1] ?? '')
  const donnees = asset.slice(entete[0].length)
  try {
    const svg = base64 ? decoderBase64(donnees) : decodeURIComponent(donnees)
    const ombre = ombrerSvg(nettoyerSvg(svg, reponse))
    return `${entete[0]}${base64 ? encoderBase64(ombre) : encodeURIComponent(ombre)}`
  } catch {
    return ''
  }
}

/**
 * Le calque de couleur d'une ombre remplie à `pourcent` depuis le bas (src/calqueDeCouleur.ts),
 * nettoyé comme `dessinPublic`. Vide si le dessin ne se lit pas : l'ombre reste seule.
 */
export function dessinEnPartie(asset: string, reponse: string, pourcent: number): string {
  const entete = PREFIXE_SVG.exec(asset)
  if (!entete) return ''
  const base64 = /;base64/i.test(entete[1] ?? '')
  const donnees = asset.slice(entete[0].length)
  try {
    const svg = base64 ? decoderBase64(donnees) : decodeURIComponent(donnees)
    const calque = calqueDeCouleur(nettoyerSvg(svg, reponse), pourcent / 100)
    return calque ? `${entete[0]}${base64 ? encoderBase64(calque) : encodeURIComponent(calque)}` : ''
  } catch {
    return ''
  }
}

/** Une ombre en train de se remplir porte aussi son calque de couleur et sa part, en pour cent. */
export type ImagePublique = { asset: string; alt: string; ombre?: true; couleur?: string; remplissage?: number }

/** Le dessin d'un mot tel qu'il part au téléphone. `enOmbre` : son ombre seulement (grilles des ombres). */
export function publicClueImage(image: unknown, reponse: string, enOmbre = false, remplissage = 0): ImagePublique | undefined {
  const bloc = image && typeof image === 'object' ? image as { asset?: unknown; alt?: unknown } : null
  if (!bloc || typeof bloc.asset !== 'string' || !bloc.asset) return undefined
  if (enOmbre) {
    const ombre = dessinEnOmbre(bloc.asset, reponse)
    if (!ombre) return undefined
    const couleur = remplissage > 0 && remplissage < 100 ? dessinEnPartie(bloc.asset, reponse, remplissage) : ''
    return couleur ? { asset: ombre, alt: ALT_DE_L_OMBRE, ombre: true, couleur, remplissage } : { asset: ombre, alt: ALT_DE_L_OMBRE, ombre: true }
  }
  const asset = dessinPublic(bloc.asset, reponse)
  if (!asset) return undefined
  const alt = typeof bloc.alt === 'string' ? bloc.alt.trim() : ''
  return { asset, alt: alt && !contientReponse(alt, reponse) ? alt : ALT_NEUTRE }
}

/** Le texte de la définition : vide pour un mot illustré (c'est le dessin qui fait la définition). */
export function publicClueText(mot: { clue?: string | null; image?: unknown; answer: string }): string {
  return publicClueImage(mot.image, mot.answer) ? '' : (mot.clue ?? '')
}
