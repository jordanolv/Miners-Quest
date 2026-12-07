import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  RANKED_DURATION_MS,
  RANKED_RULES_VERSION,
  checkTapLog,
  replay,
} from '../../shared/ranked';
import type { Pool } from './db';
import { RateLimiter } from './rateLimit';

/** Délai maximal entre l'émission de la graine et la réception du journal (manche + marge réseau). */
export const SUBMIT_GRACE_MS = 5_000;
/** Un journal ne peut pas contenir un tap postérieur au temps écoulé côté serveur (+ tolérance). */
export const CLOCK_TOLERANCE_MS = 1_000;
/** Délai minimal entre deux émissions de graine pour un même joueur (limite en base, multi-instances). */
export const MIN_RUN_INTERVAL_MS = 3_000;
export const MAX_BODY_BYTES = 16 * 1024;
export const LEADERBOARD_LIMIT = 50;

const RESERVED = new Set(['admin', 'administrator', 'root', 'system', 'moderator', 'support', 'miner', 'null']);

const pseudoSchema = z.string().regex(/^[A-Za-z0-9_-]{3,16}$/);
const registerSchema = z.object({ pseudo: pseudoSchema }).strict();
const submitSchema = z
  .object({
    taps: z.array(z.tuple([z.number(), z.number()])).max(1000),
  })
  .strict();

export type Deps = {
  pool: Pool;
  corsOrigins?: string[];
  trustProxy?: boolean;
  now?: () => number;
  /** Graine 32 bits ; injectable pour les tests. */
  randomSeed?: () => number;
  /** Limiteurs ; injectables pour les tests. */
  limits?: { register?: RateLimiter; runs?: RateLimiter; submit?: RateLimiter; read?: RateLimiter };
};

const hashSecret = (secret: string) => createHash('sha256').update(secret).digest();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createApp(deps: Deps) {
  const { pool } = deps;
  const now = deps.now ?? Date.now;
  const randomSeed = deps.randomSeed ?? (() => randomInt(0, 2 ** 32));
  const limits = {
    register: deps.limits?.register ?? new RateLimiter(5, 60_000, now),
    runs: deps.limits?.runs ?? new RateLimiter(30, 60_000, now),
    submit: deps.limits?.submit ?? new RateLimiter(30, 60_000, now),
    read: deps.limits?.read ?? new RateLimiter(120, 60_000, now),
  };

  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: (origin) => (deps.corsOrigins?.includes(origin) ? origin : null),
      allowHeaders: ['Authorization', 'Content-Type'],
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      maxAge: 600,
    })
  );
  app.use('*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: 'body_too_large' }, 413) }));
  app.onError((error, c) => {
    // Jamais de détail interne ni de secret dans la réponse ni dans les journaux.
    console.error('erreur non gérée:', error instanceof Error ? error.message : 'inconnue');
    return c.json({ error: 'internal_error' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  function clientIp(c: Context): string {
    if (deps.trustProxy) {
      const forwarded = c.req.header('x-forwarded-for');
      if (forwarded) return forwarded.split(',').pop()!.trim();
    }
    return (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket
      ?.remoteAddress ?? 'unknown';
  }

  async function readJson(c: Context): Promise<unknown | undefined> {
    try {
      return await c.req.json();
    } catch {
      return undefined;
    }
  }

  /** Authentification : `Authorization: Bearer <playerId>.<secret>`. */
  async function authenticate(c: Context): Promise<{ id: string; pseudo: string } | null> {
    const header = c.req.header('authorization') ?? '';
    const match = /^Bearer ([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,128})$/i.exec(header);
    if (!match || !UUID_RE.test(match[1])) return null;
    const { rows } = await pool.query('SELECT id, pseudo, secret_hash FROM players WHERE id = $1', [match[1]]);
    if (!rows[0]) return null;
    const expected: Buffer = rows[0].secret_hash;
    const given = hashSecret(match[2]);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    return { id: rows[0].id, pseudo: rows[0].pseudo };
  }

  app.get('/health', async (c) => {
    try {
      await pool.query('SELECT 1');
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });

  /** Version des règles et durée : permet au client de refuser une API incompatible. */
  app.get('/rules', (c) => c.json({ rulesVersion: RANKED_RULES_VERSION, durationMs: RANKED_DURATION_MS }));

  // --- Inscription par pseudo (sans compte) ---------------------------------
  app.post('/players', async (c) => {
    if (!limits.register.take(clientIp(c))) return c.json({ error: 'rate_limited' }, 429);
    const parsed = registerSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'invalid_pseudo' }, 400);
    const pseudo = parsed.data.pseudo;
    const key = pseudo.toLowerCase();
    if (RESERVED.has(key)) return c.json({ error: 'pseudo_reserved' }, 400);
    const secret = randomBytes(32).toString('base64url');
    try {
      const { rows } = await pool.query(
        'INSERT INTO players (pseudo, pseudo_key, secret_hash) VALUES ($1, $2, $3) RETURNING id',
        [pseudo, key, hashSecret(secret)]
      );
      // Le secret n'est renvoyé qu'ici, une seule fois.
      return c.json({ playerId: rows[0].id, pseudo, secret }, 201);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return c.json({ error: 'pseudo_taken' }, 409);
      throw error;
    }
  });

  // --- Émission d'une manche classée ------------------------------------------
  app.post('/runs', async (c) => {
    if (!limits.runs.take(clientIp(c))) return c.json({ error: 'rate_limited' }, 429);
    const player = await authenticate(c);
    if (!player) return c.json({ error: 'unauthorized' }, 401);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Verrou par joueur (1er dans l'ordre joueur → manche, voir /submit) : sérialise les émissions.
      await client.query('SELECT 1 FROM players WHERE id = $1 FOR UPDATE', [player.id]);
      const issuedAt = new Date(now());
      const last = await client.query(
        'SELECT issued_at FROM runs WHERE player_id = $1 ORDER BY issued_at DESC LIMIT 1',
        [player.id]
      );
      if (last.rows[0] && issuedAt.getTime() - new Date(last.rows[0].issued_at).getTime() < MIN_RUN_INTERVAL_MS) {
        await client.query('ROLLBACK');
        return c.json({ error: 'rate_limited' }, 429);
      }
      // Une seule manche en cours par joueur : l'ancienne devient « expirée ».
      await client.query("UPDATE runs SET status = 'expired' WHERE player_id = $1 AND status = 'issued'", [player.id]);
      const seed = randomSeed();
      const { rows } = await client.query(
        'INSERT INTO runs (player_id, rules_version, seed, issued_at) VALUES ($1, $2, $3, $4) RETURNING id',
        [player.id, RANKED_RULES_VERSION, seed, issuedAt]
      );
      await client.query('COMMIT');
      return c.json(
        { runId: rows[0].id, seed, rulesVersion: RANKED_RULES_VERSION, durationMs: RANKED_DURATION_MS },
        201
      );
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });

  // --- Soumission du journal : le score est recalculé, jamais lu du client -----
  app.post('/runs/:id/submit', async (c) => {
    if (!limits.submit.take(clientIp(c))) return c.json({ error: 'rate_limited' }, 429);
    const player = await authenticate(c);
    if (!player) return c.json({ error: 'unauthorized' }, 401);
    const runId = c.req.param('id');
    if (!UUID_RE.test(runId)) return c.json({ error: 'not_found' }, 404);
    const parsed = submitSchema.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: 'invalid_body' }, 400);
    const taps = parsed.data.taps;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Ordre de verrouillage COMMUN à /runs et /submit : joueur d'abord, puis manche. Sans cela, une
      // soumission (verrou manche, puis clé étrangère vers le joueur lors du 1er record) et une émission
      // (verrou joueur, puis mise à jour des manches) s'interbloquent (Postgres 40P01 → 500).
      await client.query('SELECT 1 FROM players WHERE id = $1 FOR UPDATE', [player.id]);
      // Verrou de ligne : deux soumissions simultanées de la même manche se sérialisent.
      const { rows } = await client.query(
        'SELECT id, seed, rules_version, issued_at, status FROM runs WHERE id = $1 AND player_id = $2 FOR UPDATE',
        [runId, player.id]
      );
      const run = rows[0];
      if (!run) {
        await client.query('ROLLBACK');
        return c.json({ error: 'not_found' }, 404);
      }
      if (run.status !== 'issued') {
        await client.query('ROLLBACK');
        return c.json({ error: run.status === 'expired' ? 'run_expired' : 'run_already_submitted' }, 409);
      }
      const elapsed = now() - new Date(run.issued_at).getTime();
      const reject = async (reason: string, httpStatus: 410 | 422) => {
        await client.query(
          "UPDATE runs SET status = $2, submitted_at = $3, reject_reason = $4 WHERE id = $1",
          [runId, httpStatus === 410 ? 'expired' : 'rejected', new Date(now()), reason]
        );
        await client.query('COMMIT');
        return c.json({ error: reason }, httpStatus);
      };

      if (elapsed > RANKED_DURATION_MS + SUBMIT_GRACE_MS) return await reject('submit_window_closed', 410);
      const problem = checkTapLog(taps);
      if (problem) return await reject(problem, 422);
      const lastTap = taps.length ? taps[taps.length - 1][1] : 0;
      // On ne peut pas avoir tapé « dans le futur » : journal précalculé et soumis trop tôt.
      if (lastTap > elapsed + CLOCK_TOLERANCE_MS) return await reject('log_longer_than_elapsed', 422);

      const result = replay(Number(run.seed), taps);
      if (!result.valid) return await reject(result.reason, 422);

      await client.query(
        "UPDATE runs SET status = 'submitted', submitted_at = $2, score = $3, tap_count = $4 WHERE id = $1",
        [runId, new Date(now()), result.score, taps.length]
      );
      if (result.score > 0) {
        // Règle du maximum, atomique : le record ne baisse jamais.
        await client.query(
          `INSERT INTO best_scores (player_id, rules_version, best, run_id, achieved_at)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (player_id, rules_version) DO UPDATE
             SET best = EXCLUDED.best, run_id = EXCLUDED.run_id, achieved_at = EXCLUDED.achieved_at
             WHERE EXCLUDED.best > best_scores.best`,
          [player.id, run.rules_version, result.score, runId, new Date(now())]
        );
      }
      const me = await client.query(RANK_SQL, [run.rules_version, player.id]);
      await client.query('COMMIT');
      return c.json({
        score: result.score,
        correct: result.correct,
        wrong: result.wrong,
        best: me.rows[0]?.best ?? 0,
        rank: me.rows[0] ? Number(me.rows[0].rank) : null,
      });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });

  // --- Données publiques : pseudo, record, rang. Aucun identifiant ni secret. ----
  app.get('/leaderboard', async (c) => {
    if (!limits.read.take(clientIp(c))) return c.json({ error: 'rate_limited' }, 429);
    // Entier borné strict (pas de 1.5, 1e2, ' 1', négatif, vide…) : sinon 400, jamais un 500 Postgres.
    const rawLimit = c.req.query('limit');
    if (rawLimit !== undefined && !/^[0-9]{1,3}$/.test(rawLimit)) return c.json({ error: 'invalid_limit' }, 400);
    const limit = rawLimit === undefined ? LEADERBOARD_LIMIT : Number(rawLimit);
    if (limit < 1 || limit > LEADERBOARD_LIMIT) return c.json({ error: 'invalid_limit' }, 400);
    const { rows } = await pool.query(
      `SELECT p.pseudo, b.best,
              row_number() OVER (ORDER BY b.best DESC, b.achieved_at ASC, b.player_id ASC) AS rank
         FROM best_scores b JOIN players p ON p.id = b.player_id
        WHERE b.rules_version = $1
        ORDER BY rank LIMIT $2`,
      [RANKED_RULES_VERSION, limit]
    );
    return c.json({
      rulesVersion: RANKED_RULES_VERSION,
      entries: rows.map((r) => ({ rank: Number(r.rank), pseudo: r.pseudo, best: r.best })),
    });
  });

  app.get('/me', async (c) => {
    if (!limits.read.take(clientIp(c))) return c.json({ error: 'rate_limited' }, 429);
    const player = await authenticate(c);
    if (!player) return c.json({ error: 'unauthorized' }, 401);
    const me = await pool.query(RANK_SQL, [RANKED_RULES_VERSION, player.id]);
    return c.json({
      pseudo: player.pseudo,
      best: me.rows[0]?.best ?? 0,
      rank: me.rows[0] ? Number(me.rows[0].rank) : null,
    });
  });

  return app;
}

/** Rang = 1 + nombre de joueurs strictement meilleurs (égalité : le plus ancien passe devant). */
const RANK_SQL = `
  SELECT b.best,
         1 + (SELECT count(*) FROM best_scores o
               WHERE o.rules_version = b.rules_version
                 AND (o.best > b.best OR (o.best = b.best AND (o.achieved_at < b.achieved_at
                      OR (o.achieved_at = b.achieved_at AND o.player_id < b.player_id))))) AS rank
    FROM best_scores b WHERE b.rules_version = $1 AND b.player_id = $2`;
