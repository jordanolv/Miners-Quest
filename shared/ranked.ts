/**
 * Règles du mode classé « ranked-v1 » — partagées entre l'appli (Expo) et l'API.
 * Aucune dépendance : ce fichier est importé tel quel par le client et par le serveur,
 * le serveur rejoue le journal de taps avec exactement ce code.
 *
 * Changer une règle (durée, pénalité, table des blocs, générateur) = NOUVELLE version
 * (`ranked-v2`) : un classement ne mélange jamais deux versions de règles.
 */
export const RANKED_RULES_VERSION = 'ranked-v1';
/** Durée d'une manche classée. */
export const RANKED_DURATION_MS = 10_000;
/** Bon outil : +1. Mauvais outil : −1 (le score ne descend jamais sous 0) et le bloc reste. */
export const WRONG_TAP_PENALTY = 1;
/** Écart minimal entre deux taps consécutifs (au-dessous : impossible pour un humain). */
export const MIN_TAP_GAP_MS = 30;
/** Nombre maximal de taps d'un journal (≈ 10 s / 30 ms = 333, plus une marge). */
export const MAX_TAPS = 400;
/** Outils : 1 pioche, 2 hache, 3 pelle, 4 houe (voir app/data/tools.js). */
export const TOOL_IDS = [1, 2, 3, 4] as const;
/**
 * Outil attendu pour chaque type de bloc, dans l'ordre de app/data/bloc.js
 * (dirt, haybale, stone, sand, wood). Un test vérifie la cohérence avec ce fichier.
 */
export const BLOC_TOOL_IDS = [3, 4, 1, 3, 2] as const;

/** Tap = [outil, temps en ms depuis le début de la manche]. */
export type Tap = [tool: number, tMs: number];

/** Hachage 32 bits sans état (mélange de type murmur3) : le bloc n°i se calcule à la demande. */
export function hash32(seed: number, index: number): number {
  let h = (seed >>> 0) ^ Math.imul((index + 1) | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Indice du type de bloc (dans app/data/bloc.js) à la position `index` : pas de limite de blocs. */
export function blocIndexAt(seed: number, index: number): number {
  return hash32(seed, index) % BLOC_TOOL_IDS.length;
}

/** Outil attendu pour le bloc à la position `index`. */
export function toolAt(seed: number, index: number): number {
  return BLOC_TOOL_IDS[blocIndexAt(seed, index)];
}

export type ReplayResult =
  | { valid: true; score: number; correct: number; wrong: number }
  | { valid: false; reason: string };

/** Forme et bornes du journal (sans connaître la graine). */
export function checkTapLog(taps: unknown): string | null {
  if (!Array.isArray(taps)) return 'taps_not_array';
  if (taps.length > MAX_TAPS) return 'too_many_taps';
  let previous = -Infinity;
  for (const tap of taps) {
    if (!Array.isArray(tap) || tap.length !== 2) return 'bad_tap_shape';
    const [tool, t] = tap;
    if (!Number.isInteger(tool) || !(TOOL_IDS as readonly number[]).includes(tool)) {
      return 'bad_tool';
    }
    if (!Number.isInteger(t) || t < 0 || t >= RANKED_DURATION_MS) return 'bad_time';
    if (t - previous < MIN_TAP_GAP_MS) return 'taps_too_close';
    previous = t;
  }
  return null;
}

/** Rejoue un journal sur une graine et calcule le score (utilisé par le serveur ET le client). */
export function replay(seed: number, taps: unknown): ReplayResult {
  const problem = checkTapLog(taps);
  if (problem) return { valid: false, reason: problem };
  let index = 0;
  let score = 0;
  let wrong = 0;
  for (const [tool] of taps as Tap[]) {
    if (tool === toolAt(seed, index)) {
      index += 1;
      score += 1;
    } else {
      wrong += 1;
      score = Math.max(0, score - WRONG_TAP_PENALTY);
    }
  }
  return { valid: true, score, correct: index, wrong };
}
