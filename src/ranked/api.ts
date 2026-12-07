import { API_URL } from './config';
import type { Identity } from './identityStore';

/** Réseau injoignable, délai dépassé ou réponse illisible : le classement est indisponible. */
export class NetworkError extends Error {
  constructor() {
    super('network');
  }
}

/** Réponse d'erreur de l'API (code stable, voir server/src/app.ts). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string
  ) {
    super(code);
  }
}

const TIMEOUT_MS = 8000;

async function request<T>(
  method: 'GET' | 'POST',
  path: string,
  options: { body?: unknown; identity?: Identity | null } = {}
): Promise<T> {
  if (!API_URL) throw new NetworkError();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.identity) {
      headers.Authorization = `Bearer ${options.identity.playerId}.${options.identity.secret}`;
    }
    const response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new NetworkError();
    }
    if (!response.ok) {
      const code = (data as { error?: string } | null)?.error;
      throw new ApiError(response.status, typeof code === 'string' ? code : 'unknown');
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError || error instanceof NetworkError) throw error;
    throw new NetworkError();
  } finally {
    clearTimeout(timer);
  }
}

export type Run = { runId: string; seed: number; rulesVersion: string; durationMs: number };
export type SubmitResult = {
  score: number;
  correct: number;
  wrong: number;
  best: number;
  rank: number | null;
};
export type LeaderboardEntry = { rank: number; pseudo: string; best: number };
export type Me = { pseudo: string; best: number; rank: number | null };

export const rankedApi = {
  rules: () => request<{ rulesVersion: string; durationMs: number }>('GET', '/rules'),
  register: (pseudo: string) =>
    request<{ playerId: string; pseudo: string; secret: string }>('POST', '/players', {
      body: { pseudo },
    }),
  startRun: (identity: Identity) => request<Run>('POST', '/runs', { body: {}, identity }),
  submit: (identity: Identity, runId: string, taps: [number, number][]) =>
    request<SubmitResult>('POST', `/runs/${runId}/submit`, { body: { taps }, identity }),
  leaderboard: () => request<{ entries: LeaderboardEntry[] }>('GET', '/leaderboard'),
  me: (identity: Identity) => request<Me>('GET', '/me', { identity }),
};
