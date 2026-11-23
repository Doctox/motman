import { useEffect, useState } from 'react'
import type { MatchState } from '../matches'
import { serverNow } from '../serverClock'

// ─────────────────────────────────────────────────────────────────────────────
// LA FENÊTRE DE LECTURE — les trente secondes avant le tout premier tour
// (dix au départ, trente depuis le 19/09/2026).
//
// Le premier joueur découvrait la grille pendant que son chronomètre tournait
// déjà, là où le second avait lu les définitions pendant le tour du premier.
// Le serveur retarde donc `turn_started_at` de trente secondes sur une partie en
// temps limité (FIRST_TURN_READING_MS) : le tour n°1 ne court pour personne, et
// les deux joueurs lisent en même temps.
//
// Depuis le 23/11/2026, le joueur dont c'est le tour peut y jouer sans attendre
// (`jouableEnLecture`, gameRules.ts) : la fenêtre ne fait plus que retenir son
// chrono. Ce décompte reste donc celui du cercle pendant qu'il joue.
//
// Le client n'invente rien et ne décide de rien : il lit l'heure du serveur.
// Une fenêtre qui se croirait ouverte côté joueur alors que le tour a commencé
// lui volerait son temps — c'est précisément le défaut qu'on répare.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Secondes restantes avant le début du premier tour, ou `null` hors fenêtre.
 *
 * Bornée au tour n°1 d'une partie en temps limité : les tours suivants gardent
 * leur brève préparation, qu'il n'y a aucune raison d'annoncer, et l'illimité
 * n'a pas de course contre la montre.
 */
export function useReadingWindow(match: MatchState | null): number | null {
  const restantA = (instant: number): number | null => {
    if (!match || match.status !== 'active') return null
    if (match.pace !== 'realtime' || match.turnNumber !== 1) return null
    const debut = new Date(match.turnStartedAt).getTime()
    if (!Number.isFinite(debut) || instant >= debut) return null
    return Math.max(1, Math.ceil((debut - instant) / 1_000))
  }

  const [, setRestant] = useState(() => restantA(serverNow()))
  useEffect(() => {
    const relire = () => setRestant(restantA(serverNow()))
    relire()
    if (restantA(serverNow()) === null) return
    // Quatre battements par seconde : le chiffre change à la bonne seconde même
    // quand l'onglet a pris du retard, et la fenêtre se ferme sans délai.
    const battement = setInterval(relire, 250)
    return () => clearInterval(battement)
  }, [match?.id, match?.status, match?.pace, match?.turnNumber, match?.turnStartedAt])

  // Relu à CHAQUE rendu, comme `useTurnPhase` : depuis le 23/11/2026, le premier geste de
  // l'autre coupe la lecture, et sa lettre arrive dans la même partie que le nouveau début
  // de tour. L'état ne servait qu'à battre la seconde : il gardait la lecture ouverte un
  // rendu de trop, et la lettre s'affichait sous « Lis la grille ».
  return restantA(serverNow())
}

// La consigne n'est plus une bulle flottante (15/10/2026, D3) : posée sur le
// titre du chevalet, elle en cachait le texte, qu'on devinait dessous. Elle EST
// maintenant ce titre, le temps de la lecture (MultiplayerGame.tsx,
// `.rack-heading.is-lecture`). Le décompte, lui, reste dans le cercle du jeu,
// là où le joueur regarde déjà le temps (TurnTiming.tsx).
