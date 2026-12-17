import avatarCatalogData from './data/avatar.catalog.json'
import { BASKET_PITY_MAX, basketRarityProbabilities } from './progressionRewards'

export type CosmeticRarity = 'commun' | 'singulier' | 'rare' | 'precieux' | 'exceptionnel' | 'legendaire'
export type CosmeticKind = 'avatar' | 'frame' | 'animation'

export type AvatarDefinition = {
  id: string
  name: string
  kind: 'human' | 'animal' | 'object' | 'flag'
  asset: string
  availability: 'starter' | 'epicerie' | 'easter-egg'
  pricePlumes: number
  tags: string[]
}

export type FrameDefinition = {
  id: string
  name: string
  description: string
  asset?: string
  /** Lumière posée sur l'art et animée à part (les citrouilles qui vacillent) :
   *  même image, même cadrage que `asset`, transparente hors de la lueur. */
  glow?: string
  pricePlumes: number
  rarity: CosmeticRarity
  /** `easter-egg` : ni en vente ni dans un panier, il se mérite ailleurs (le carnet). */
  availability: 'starter' | 'epicerie' | 'easter-egg'
  /** Le nombre de timbres qui donne ce cadre. Le serveur tient le même dans `stamp_book_frames`. */
  carnet?: number
}

export type AnimationDefinition = {
  id: string
  name: string
  description: string
  asset?: string
  poster?: string
  pricePlumes: number
  rarity: CosmeticRarity
  availability: 'starter' | 'epicerie'
}

export type BasketDefinition = {
  id: string
  name: string
  description: string
  pricePlumes: number
  cloth: 'sage' | 'coral' | 'night'
}

export type CosmeticReward = {
  kind: CosmeticKind
  id: string
  name: string
  rarity: CosmeticRarity
  asset?: string
  /** Objet déjà possédé : il n'est pas ajouté, `refund` plumes sont rendues. */
  duplicate?: boolean
  refund?: number
}

export type PlayerCosmetics = {
  version: 1
  playerId: string
  plumes: number
  ownedAvatarIds: string[]
  ownedFrameIds: string[]
  ownedAnimationIds: string[]
  equippedAvatarId: string
  equippedFrameId: string
  equippedAnimationId: string
  openedBaskets: number
  /** Paniers offerts en réserve, gagnés par la série du défi du jour (serveur). */
  freeBaskets: number
  /** Gels de série en poche (serveur : player_wallets.streak_freezes), 3 au plus. */
  streakFreezes: number
  basketPity: number
  basketOdds: Record<CosmeticRarity, number>
  transactions: string[]
}

const STORAGE_KEY = 'motman-cosmetics-v1'
const WELCOME_PLUMES = 600
export const AVATAR_PRICE_BY_KIND = {
  human: 1_400,
  animal: 1_800,
  object: 2_200,
  // Les drapeaux (14/09/2026) : même prix que les humains, choix du propriétaire.
  flag: 1_400,
} as const

export const AVATARS = (avatarCatalogData.avatars as AvatarDefinition[]).map(avatar => avatar.availability === 'starter'
  ? avatar
  : { ...avatar, pricePlumes: AVATAR_PRICE_BY_KIND[avatar.kind] })

export const FRAMES: FrameDefinition[] = [
  { id: 'cadre-ivoire', name: 'Ivoire', description: 'Le cadre MotMan classique.', pricePlumes: 0, rarity: 'commun', availability: 'starter' },
  { id: 'cadre-sauge', name: 'Sauge', description: 'Un double filet végétal apaisant.', pricePlumes: 1_200, rarity: 'commun', availability: 'epicerie' },
  { id: 'cadre-terracotta', name: 'Terre cuite', description: 'Deux lignes chaudes et délicates.', pricePlumes: 1_250, rarity: 'commun', availability: 'epicerie' },
  { id: 'cadre-encre', name: 'Encre', description: 'Un tracé profond aux reflets bleutés.', pricePlumes: 1_300, rarity: 'commun', availability: 'epicerie' },
  { id: 'cadre-laiton', name: 'Laiton', description: 'Un cercle sobre aux accents dorés.', pricePlumes: 1_350, rarity: 'commun', availability: 'epicerie' },
  { id: 'cadre-osier', name: 'Osier', description: 'Osier tressé couleur miel, noué de raphia.', asset: '/assets/frames/cadre-osier.webp', pricePlumes: 1_400, rarity: 'commun', availability: 'epicerie' },
  { id: 'cadre-rosee', name: 'Rosée', description: 'Feuilles de sauge et perles de rosée.', asset: '/assets/frames/cadre-rosee.webp', pricePlumes: 1_600, rarity: 'singulier', availability: 'epicerie' },
  { id: 'cadre-paquerettes', name: 'Pâquerettes', description: 'Herbes tressées et couronne de pâquerettes.', asset: '/assets/frames/cadre-paquerettes.webp', pricePlumes: 1_650, rarity: 'singulier', availability: 'epicerie' },
  { id: 'cadre-coquelicot', name: 'Coquelicot', description: 'Pétales rouges sur ivoire.', asset: '/assets/frames/cadre-coquelicot.webp', pricePlumes: 1_700, rarity: 'singulier', availability: 'epicerie' },
  { id: 'cadre-porcelaine', name: 'Porcelaine', description: 'Fleurs cobalt et éclats de kintsugi.', asset: '/assets/frames/cadre-porcelaine.webp', pricePlumes: 1_800, rarity: 'singulier', availability: 'epicerie' },
  { id: 'cadre-tricot', name: 'Tricot', description: 'Grosse laine, pelote et aiguilles de bois.', asset: '/assets/frames/cadre-tricot.webp', pricePlumes: 1_850, rarity: 'singulier', availability: 'epicerie' },
  { id: 'cadre-herbier', name: 'Herbier', description: 'Fougères anciennes et fermoirs dorés.', asset: '/assets/frames/cadre-herbier.webp', pricePlumes: 2_100, rarity: 'rare', availability: 'epicerie' },
  { id: 'cadre-maree', name: 'Marée', description: 'Vagues sculptées et perle marine.', asset: '/assets/frames/cadre-maree.webp', pricePlumes: 2_300, rarity: 'rare', availability: 'epicerie' },
  { id: 'cadre-ruche', name: 'Ruche', description: 'Alvéoles de miel et abeilles dodues.', asset: '/assets/frames/cadre-ruche.webp', pricePlumes: 2_300, rarity: 'rare', availability: 'epicerie' },
  { id: 'cadre-salon-the', name: 'Salon de thé', description: 'Porcelaine fleurie, théière et biscuits.', asset: '/assets/frames/cadre-salon-the.webp', pricePlumes: 2_400, rarity: 'rare', availability: 'epicerie' },
  { id: 'cadre-bibliotheque', name: 'Bibliothèque', description: 'Livres anciens et plume d’ivoire.', asset: '/assets/frames/cadre-bibliotheque.webp', pricePlumes: 2_500, rarity: 'rare', availability: 'epicerie' },
  { id: 'cadre-braise', name: 'Braise', description: 'Flammes de terre cuite et ambre.', asset: '/assets/frames/cadre-braise.webp', pricePlumes: 3_400, rarity: 'precieux', availability: 'epicerie' },
  { id: 'cadre-sous-bois', name: 'Sous-bois', description: 'Feuilles rousses, glands dorés et petits cèpes.', asset: '/assets/frames/cadre-sous-bois.webp', pricePlumes: 3_500, rarity: 'precieux', availability: 'epicerie' },
  { id: 'cadre-royal', name: 'Royal', description: 'Velours émeraude et joyaux couronnés.', asset: '/assets/frames/cadre-royal.webp', pricePlumes: 3_700, rarity: 'precieux', availability: 'epicerie' },
  { id: 'cadre-encrier', name: 'Encrier', description: 'Plumes d’or et encre nocturne.', asset: '/assets/frames/cadre-encrier.webp', pricePlumes: 4_000, rarity: 'precieux', availability: 'epicerie' },
  { id: 'cadre-clair-de-lune', name: 'Clair de lune', description: 'Croissant de lune et astres dorés.', asset: '/assets/frames/cadre-clair-de-lune.webp', pricePlumes: 5_200, rarity: 'exceptionnel', availability: 'epicerie' },
  { id: 'cadre-houx', name: 'Houx de Noël', description: 'Couronne de houx, rubans rouges et étoile d’or.', asset: '/assets/frames/cadre-houx.webp', pricePlumes: 5_400, rarity: 'exceptionnel', availability: 'epicerie' },
  { id: 'cadre-givre', name: 'Givre', description: 'Cristaux d’argent et saphirs glacés.', asset: '/assets/frames/cadre-givre.webp', pricePlumes: 5_600, rarity: 'exceptionnel', availability: 'epicerie' },
  { id: 'cadre-aurore', name: 'Aurore', description: 'Rubans célestes et soleil d’opale.', asset: '/assets/frames/cadre-aurore.webp', pricePlumes: 6_000, rarity: 'exceptionnel', availability: 'epicerie' },
  { id: 'cadre-constellation', name: 'Constellation', description: 'Orbite céleste et couronne d’étoiles.', asset: '/assets/frames/cadre-constellation.webp', pricePlumes: 7_800, rarity: 'legendaire', availability: 'epicerie' },
  { id: 'cadre-citrouilles', name: 'Citrouilles', description: 'Citrouilles qui s’illuminent, lune d’or et chauves-souris.', asset: '/assets/frames/cadre-citrouilles.webp', glow: '/assets/frames/cadre-citrouilles-lueur.webp', pricePlumes: 8_000, rarity: 'legendaire', availability: 'epicerie' },
  { id: 'cadre-dragon-dore', name: 'Dragon doré', description: 'Gardien d’or serti d’émeraudes.', asset: '/assets/frames/cadre-dragon-dore.webp', pricePlumes: 8_400, rarity: 'legendaire', availability: 'epicerie' },
  { id: 'cadre-jardin-des-songes', name: 'Jardin des songes', description: 'Fleurs lumineuses et papillons de nuit.', asset: '/assets/frames/cadre-jardin-des-songes.webp', pricePlumes: 9_000, rarity: 'legendaire', availability: 'epicerie' },
  { id: 'cadre-dentelure', name: 'Dentelure', description: 'Papier ivoire dentelé, timbres et cachet postal.', asset: '/assets/frames/cadre-dentelure.webp', pricePlumes: 0, rarity: 'rare', availability: 'easter-egg', carnet: 50 },
  { id: 'cadre-cachet-de-cire', name: 'Cachet de cire', description: 'Éventail de timbres et sceau à la plume.', asset: '/assets/frames/cadre-cachet-de-cire.webp', pricePlumes: 0, rarity: 'precieux', availability: 'easter-egg', carnet: 100 },
  { id: 'cadre-quatre-saisons', name: 'Quatre saisons', description: 'Une année de timbres, quatre sceaux et une loupe.', asset: '/assets/frames/cadre-quatre-saisons.webp', pricePlumes: 0, rarity: 'legendaire', availability: 'easter-egg', carnet: 365 },
]

export const NO_ANIMATION_ID = 'animation-none'

export const ANIMATIONS: AnimationDefinition[] = [
  { id: NO_ANIMATION_ID, name: 'Sans animation', description: 'Un portrait immobile et épuré.', pricePlumes: 0, rarity: 'commun', availability: 'starter' },
  { id: 'eclat', name: 'Éclat', description: 'Un reflet doré parcourt doucement le portrait.', asset: '/assets/animations/lab/eclat.png', poster: '/assets/animations/lab/eclat-poster.webp', pricePlumes: 1_200, rarity: 'commun', availability: 'epicerie' },
  { id: 'etincelle', name: 'Étincelle', description: 'Une petite lumière s’ouvre puis se referme.', asset: '/assets/animations/lab/etincelle.png', poster: '/assets/animations/lab/etincelle-poster.webp', pricePlumes: 1_250, rarity: 'commun', availability: 'epicerie' },
  { id: 'poussiere-dor', name: 'Poussière d’or', description: 'Quelques grains lumineux dérivent sans insister.', asset: '/assets/animations/lab/poussiere-dor.png', poster: '/assets/animations/lab/poussiere-dor-poster.webp', pricePlumes: 1_300, rarity: 'commun', availability: 'epicerie' },
  { id: 'tasse-the', name: 'Tasse de thé', description: 'La vapeur d’une tasse s’enroule en petit cœur.', asset: '/assets/animations/lab/tasse-the-2.png', poster: '/assets/animations/lab/tasse-the-2-poster.webp', pricePlumes: 1_300, rarity: 'commun', availability: 'epicerie' },
  { id: 'flocons', name: 'Flocons', description: 'Des flocons de neige tombent en se balançant autour du portrait.', asset: '/assets/animations/lab/flocons.png', poster: '/assets/animations/lab/flocons-poster.webp', pricePlumes: 1_300, rarity: 'commun', availability: 'epicerie' },
  { id: 'souffle', name: 'Souffle', description: 'Trois courants légers effleurent le portrait.', asset: '/assets/animations/lab/souffle.png', poster: '/assets/animations/lab/souffle-poster.webp', pricePlumes: 1_350, rarity: 'commun', availability: 'epicerie' },
  { id: 'halo', name: 'Halo', description: 'Un cercle doré respire autour de l’avatar.', asset: '/assets/animations/lab/halo.png', poster: '/assets/animations/lab/halo-poster.webp', pricePlumes: 1_400, rarity: 'commun', availability: 'epicerie' },
  { id: 'lucioles', name: 'Lucioles', description: 'Quelques lumières dérivent et s’éteignent doucement.', asset: '/assets/animations/lab/lucioles.png', poster: '/assets/animations/lab/lucioles-poster.webp', pricePlumes: 1_750, rarity: 'singulier', availability: 'epicerie' },
  { id: 'chauves-souris', name: 'Chauves-souris', description: 'Trois petites chauves-souris dansent autour du portrait.', asset: '/assets/animations/lab/chauves-souris.png', poster: '/assets/animations/lab/chauves-souris-poster.webp', pricePlumes: 1_800, rarity: 'singulier', availability: 'epicerie' },
  { id: 'escargot', name: 'Escargot', description: 'Il fait le tour du cadre en laissant une traînée qui brille.', asset: '/assets/animations/lab/escargot.png', poster: '/assets/animations/lab/escargot-poster.webp', pricePlumes: 1_800, rarity: 'singulier', availability: 'epicerie' },
  { id: 'brume-irisee', name: 'Brume irisée', description: 'Des nappes opalines respirent doucement.', asset: '/assets/animations/lab/brume-irisee.png', poster: '/assets/animations/lab/brume-irisee-poster.webp', pricePlumes: 1_850, rarity: 'singulier', availability: 'epicerie' },
  { id: 'coccinelle', name: 'Coccinelle', description: 'Elle se promène, ouvre ses ailes et fait un tour.', asset: '/assets/animations/lab/coccinelle.png', poster: '/assets/animations/lab/coccinelle-poster.webp', pricePlumes: 1_900, rarity: 'singulier', availability: 'epicerie' },
  { id: 'constellation', name: 'Constellation', description: 'De petites étoiles apparaissent puis s’effacent.', asset: '/assets/animations/lab/constellation.png', poster: '/assets/animations/lab/constellation-poster.webp', pricePlumes: 1_950, rarity: 'singulier', availability: 'epicerie' },
  { id: 'plume', name: 'Plume', description: 'Une plume légère descend en suivant le vent.', asset: '/assets/animations/lab/plume.png', poster: '/assets/animations/lab/plume-poster.webp', pricePlumes: 2_400, rarity: 'rare', availability: 'epicerie' },
  { id: 'feuille-automne', name: 'Feuilles d’automne', description: 'Une pluie cuivrée tourbillonne doucement.', asset: '/assets/animations/lab/feuille-automne.png', poster: '/assets/animations/lab/feuille-automne-poster.webp', pricePlumes: 2_550, rarity: 'rare', availability: 'epicerie' },
  { id: 'chat-endormi', name: 'Chat endormi', description: 'Un chaton roux dort en boule et entrouvre un œil.', asset: '/assets/animations/lab/chat-endormi.png', poster: '/assets/animations/lab/chat-endormi-poster.webp', pricePlumes: 2_600, rarity: 'rare', availability: 'epicerie' },
  { id: 'etoiles-filantes', name: 'Étoiles filantes', description: 'Trois étoiles filantes glissent autour du portrait.', asset: '/assets/animations/lab/etoiles-filantes.png', poster: '/assets/animations/lab/etoiles-filantes-poster.webp', pricePlumes: 2_650, rarity: 'rare', availability: 'epicerie' },
  { id: 'lune-vagabonde', name: 'Lune vagabonde', description: 'Une lune nacrée passe avec ses étoiles.', asset: '/assets/animations/lab/lune-vagabonde.png', poster: '/assets/animations/lab/lune-vagabonde-poster.webp', pricePlumes: 2_700, rarity: 'rare', availability: 'epicerie' },
  { id: 'rouge-gorge', name: 'Rouge-gorge', description: 'Il se pose sur le cadre, sautille et chante.', asset: '/assets/animations/lab/rouge-gorge.png', poster: '/assets/animations/lab/rouge-gorge-poster.webp', pricePlumes: 2_700, rarity: 'rare', availability: 'epicerie' },
  { id: 'feu-artifice', name: 'Feu d’artifice', description: 'Deux fusées, puis un bouquet d’or au-dessus du portrait.', asset: '/assets/animations/lab/feu-artifice.png', poster: '/assets/animations/lab/feu-artifice-poster.webp', pricePlumes: 2_750, rarity: 'rare', availability: 'epicerie' },
  { id: 'rosee', name: 'Rosée', description: 'Une goutte fait naître une onde délicate.', asset: '/assets/animations/lab/rosee.png', poster: '/assets/animations/lab/rosee-poster.webp', pricePlumes: 3_700, rarity: 'precieux', availability: 'epicerie' },
  { id: 'prisme', name: 'Prisme', description: 'Des reflets irisés glissent sur le portrait.', asset: '/assets/animations/lab/prisme.png', poster: '/assets/animations/lab/prisme-poster.webp', pricePlumes: 3_900, rarity: 'precieux', availability: 'epicerie' },
  { id: 'ecume', name: 'Écume', description: 'Un ressac discret libère des bulles nacrées.', asset: '/assets/animations/lab/ecume.png', poster: '/assets/animations/lab/ecume-poster.webp', pricePlumes: 4_100, rarity: 'precieux', availability: 'epicerie' },
  { id: 'petales', name: 'Pétales', description: 'Une pluie légère traverse naturellement le portrait.', asset: '/assets/animations/lab/petales.png', poster: '/assets/animations/lab/petales-poster.webp', pricePlumes: 5_600, rarity: 'exceptionnel', availability: 'epicerie' },
  { id: 'papillons-du-songe', name: 'Papillons du songe', description: 'De petits papillons se croisent puis repartent.', asset: '/assets/animations/lab/papillons-du-songe-2.png', poster: '/assets/animations/lab/papillons-du-songe-2-poster.webp', pricePlumes: 5_900, rarity: 'exceptionnel', availability: 'epicerie' },
  { id: 'carpes-celestes', name: 'Carpes célestes', description: 'Deux carpes lumineuses nagent de concert.', asset: '/assets/animations/lab/carpes-celestes.png', poster: '/assets/animations/lab/carpes-celestes-poster.webp', pricePlumes: 6_200, rarity: 'exceptionnel', availability: 'epicerie' },
  { id: 'oiseau-de-lumiere', name: 'L’Oiseau de lumière', description: 'La lumière prend son envol puis se disperse.', asset: '/assets/animations/lab/oiseau-de-lumiere-2.png', poster: '/assets/animations/lab/oiseau-de-lumiere-2-poster.webp', pricePlumes: 8_200, rarity: 'legendaire', availability: 'epicerie' },
  { id: 'serpent-emeraude', name: 'Serpent d’émeraude', description: 'Une lumière verte s’incarne, ondule puis s’efface.', asset: '/assets/animations/lab/serpent-emeraude.png', poster: '/assets/animations/lab/serpent-emeraude-poster.webp', pricePlumes: 8_600, rarity: 'legendaire', availability: 'epicerie' },
  { id: 'dragon-solaire', name: 'Dragon solaire', description: 'La lumière forme un dragon avant de se disperser.', asset: '/assets/animations/lab/dragon-solaire-2.png', poster: '/assets/animations/lab/dragon-solaire-2-poster.webp', pricePlumes: 9_000, rarity: 'legendaire', availability: 'epicerie' },
]

export const BASKETS: BasketDefinition[] = [
  { id: 'panier-epicerie', name: 'Panier de l’Épicerie', description: 'Un avatar, un cadre ou une animation au hasard. Déjà dans ta collection ? 30 % de sa valeur te revient en plumes.', pricePlumes: 999, cloth: 'sage' },
]

/**
 * Le tout premier panier d'un joueur est offert (14/09/2026). Le serveur applique
 * la même règle dans `server_open_basket` (migration 20260914170000) : tant que
 * `opened_baskets` vaut 0, l'ouverture ne coûte rien.
 */
export function isFirstBasketFree(cosmetics: Pick<PlayerCosmetics, 'openedBaskets'>): boolean {
  return cosmetics.openedBaskets === 0
}

type BasketWallet = Pick<PlayerCosmetics, 'openedBaskets'> & Partial<Pick<PlayerCosmetics, 'freeBaskets'>>

/**
 * L'ouverture est-elle gratuite ? Le premier panier, ou un panier offert par la
 * série du défi du jour (migration 20260914200000 : un panier offert se consomme,
 * le premier panier n'en consomme pas).
 */
export function isBasketFree(cosmetics: BasketWallet): boolean {
  return isFirstBasketFree(cosmetics) || (cosmetics.freeBaskets ?? 0) > 0
}

export function basketPriceFor(cosmetics: BasketWallet, basket: BasketDefinition): number {
  return isBasketFree(cosmetics) ? 0 : basket.pricePlumes
}

/** Ce que le joueur possède parmi tout ce que l'Épicerie vend. */
export function collectionProgress(cosmetics: Pick<PlayerCosmetics, 'ownedAvatarIds' | 'ownedFrameIds' | 'ownedAnimationIds'>): { owned: number; total: number } {
  const forSale = [
    ...AVATARS.filter(item => item.availability === 'epicerie').map(item => cosmetics.ownedAvatarIds.includes(item.id)),
    ...FRAMES.filter(item => item.availability === 'epicerie').map(item => cosmetics.ownedFrameIds.includes(item.id)),
    ...ANIMATIONS.filter(item => item.availability === 'epicerie').map(item => cosmetics.ownedAnimationIds.includes(item.id)),
  ]
  return { owned: forSale.filter(Boolean).length, total: forSale.length }
}

export function avatarRarity(avatar: AvatarDefinition): CosmeticRarity {
  if (avatar.availability === 'starter' || avatar.kind === 'human' || avatar.kind === 'flag') return 'commun'
  if (avatar.kind === 'animal') return 'singulier'
  return 'rare'
}

export function getAvatar(id: string): AvatarDefinition {
  return AVATARS.find(avatar => avatar.id === id) ?? AVATARS[0]
}

export function getFrame(id: string): FrameDefinition {
  return FRAMES.find(frame => frame.id === id) ?? FRAMES[0]
}

export function getAnimation(id: string): AnimationDefinition {
  return ANIMATIONS.find(animation => animation.id === id) ?? ANIMATIONS[0]
}

function createPlayerCosmetics(playerId: string): PlayerCosmetics {
  return {
    version: 1,
    playerId,
    plumes: WELCOME_PLUMES,
    ownedAvatarIds: ['plume-motman'],
    ownedFrameIds: ['cadre-ivoire'],
    ownedAnimationIds: [NO_ANIMATION_ID],
    equippedAvatarId: 'plume-motman',
    equippedFrameId: 'cadre-ivoire',
    equippedAnimationId: NO_ANIMATION_ID,
    openedBaskets: 0,
    freeBaskets: 0,
    streakFreezes: 0,
    basketPity: 0,
    basketOdds: basketRarityProbabilities(0),
    transactions: ['welcome-credit'],
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function migratePlayerCosmetics(value: unknown, playerId: string): PlayerCosmetics | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<PlayerCosmetics>
  if (candidate.version !== 1 || candidate.playerId !== playerId) return null
  if (!isStringArray(candidate.ownedAvatarIds) || !isStringArray(candidate.ownedFrameIds)) return null
  const ownedAvatarIds = [...new Set(['plume-motman', ...candidate.ownedAvatarIds])].filter(id => AVATARS.some(avatar => avatar.id === id))
  const ownedFrameIds = [...new Set(['cadre-ivoire', ...candidate.ownedFrameIds])].filter(id => FRAMES.some(frame => frame.id === id))
  const ownedAnimationIds = [...new Set([NO_ANIMATION_ID, ...(isStringArray(candidate.ownedAnimationIds) ? candidate.ownedAnimationIds : [])])].filter(id => ANIMATIONS.some(animation => animation.id === id))
  return {
    version: 1,
    playerId,
    plumes: Math.max(0, Math.floor(candidate.plumes ?? 0)),
    ownedAvatarIds,
    ownedFrameIds,
    ownedAnimationIds,
    equippedAvatarId: ownedAvatarIds.includes(candidate.equippedAvatarId ?? '') ? candidate.equippedAvatarId! : 'plume-motman',
    equippedFrameId: ownedFrameIds.includes(candidate.equippedFrameId ?? '') ? candidate.equippedFrameId! : 'cadre-ivoire',
    equippedAnimationId: ownedAnimationIds.includes(candidate.equippedAnimationId ?? '') ? candidate.equippedAnimationId! : NO_ANIMATION_ID,
    openedBaskets: Math.max(0, Math.floor(candidate.openedBaskets ?? 0)),
    freeBaskets: Math.max(0, Math.floor(candidate.freeBaskets ?? 0)),
    streakFreezes: Math.max(0, Math.floor(candidate.streakFreezes ?? 0)),
    basketPity: Math.max(0, Math.min(BASKET_PITY_MAX, Math.floor(candidate.basketPity ?? 0))),
    basketOdds: candidate.basketOdds ?? basketRarityProbabilities(candidate.basketPity ?? 0),
    transactions: isStringArray(candidate.transactions) ? candidate.transactions.slice(-300) : [],
  }
}

export function loadPlayerCosmetics(playerId: string): PlayerCosmetics {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored) {
      const migrated = migratePlayerCosmetics(JSON.parse(stored), playerId)
      if (migrated) return migrated
    }
  } catch {
    // Une collection locale incomplète est remplacée sans toucher au profil.
  }
  return createPlayerCosmetics(playerId)
}

export function savePlayerCosmetics(cosmetics: PlayerCosmetics): PlayerCosmetics {
  // Stockage bloqué (navigateur qui refuse les données de site) : le jeu doit
  // quand même démarrer, le serveur reste la source de vérité.
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cosmetics)) } catch { /* voir ci-dessus */ }
  window.dispatchEvent(new CustomEvent<PlayerCosmetics>('motman:cosmetics', { detail: cosmetics }))
  return cosmetics
}

export function frameClassName(frameId: string): string {
  return `cosmetic-frame cosmetic-frame--${getFrame(frameId).id}`
}
