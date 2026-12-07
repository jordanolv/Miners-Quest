import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BLOC_TOOL_IDS,
  blocIndexAt,
  MAX_TAPS,
  MIN_TAP_GAP_MS,
  RANKED_DURATION_MS,
  checkTapLog,
  replay,
  toolAt,
  type Tap,
} from '../../shared/ranked';

const SEED = 123456789;

/** Taps parfaits : on connaît la suite de blocs grâce à la graine. */
function perfect(n: number, gap = 100): Tap[] {
  return Array.from({ length: n }, (_, i) => [toolAt(SEED, i), i * gap] as Tap);
}

describe('moteur partagé ranked-v1', () => {
  it('est déterministe et sans limite de blocs', () => {
    expect(toolAt(SEED, 5)).toBe(toolAt(SEED, 5));
    expect(toolAt(SEED, 10_000)).toBeGreaterThanOrEqual(1);
    const seeds = new Set(Array.from({ length: 50 }, (_, i) => toolAt(SEED + i, 0)));
    expect(seeds.size).toBeGreaterThan(1);
  });

  it('distribue les 5 types de blocs de façon raisonnable', () => {
    const counts = new Array(5).fill(0);
    for (let i = 0; i < 5000; i++) counts[blocIndexAt(SEED, i)]++;
    for (const c of counts) expect(c).toBeGreaterThan(0);
  });

  it('la table des outils correspond à src/data/bloc.js', () => {
    const src = readFileSync(new URL('../../src/data/bloc.js', import.meta.url), 'utf8');
    const tools = [...src.matchAll(/toolsId:\s*(\d+)/g)].map((m) => Number(m[1]));
    expect(tools).toEqual([...BLOC_TOOL_IDS]);
  });

  it('+1 par bon outil', () => {
    const r = replay(SEED, perfect(20));
    expect(r).toEqual({ valid: true, score: 20, correct: 20, wrong: 0 });
  });

  it('−1 par mauvais outil (plancher 0) : taper les 4 outils à la suite ne rapporte pas', () => {
    expect(replay(SEED, [[(toolAt(SEED, 0) % 4) + 1, 100]])).toMatchObject({ score: 0, wrong: 1 });
    // Stratégie « spam » : cycle 1,2,3,4 sans regarder, sur 300 taps, sur beaucoup de graines
    let total = 0;
    const seeds = 200;
    for (let s = 0; s < seeds; s++) {
      const taps: Tap[] = Array.from({ length: 300 }, (_, i) => [(i % 4) + 1, i * 33] as Tap);
      const r = replay(1000 + s, taps);
      if (!r.valid) throw new Error(r.reason);
      total += r.score;
    }
    const spam = total / seeds;
    // un joueur qui regarde (même à 100 ms/tap) fait ~100 ; le spam reste très en dessous
    expect(spam).toBeLessThan(40);
    expect(replay(SEED, perfect(100)).valid && (replay(SEED, perfect(100)) as { score: number }).score).toBe(100);
  });

  it('rejette les journaux invalides', () => {
    expect(checkTapLog('x')).toBe('taps_not_array');
    expect(checkTapLog([[1]])).toBe('bad_tap_shape');
    expect(checkTapLog([[9, 100]])).toBe('bad_tool');
    expect(checkTapLog([[1, 1.5]])).toBe('bad_time');
    expect(checkTapLog([[1, RANKED_DURATION_MS]])).toBe('bad_time');
    expect(checkTapLog([[1, -1]])).toBe('bad_time');
    expect(checkTapLog([[1, 100], [2, 100 + MIN_TAP_GAP_MS - 1]])).toBe('taps_too_close');
    expect(checkTapLog([[1, 200], [2, 100]])).toBe('taps_too_close');
    expect(checkTapLog(Array.from({ length: MAX_TAPS + 1 }, (_, i) => [1, i * 30]))).toBe('too_many_taps');
    expect(checkTapLog([])).toBeNull();
  });
});
