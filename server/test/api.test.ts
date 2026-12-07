import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';
import { RANKED_DURATION_MS, toolAt, type Tap } from '../../shared/ranked';
import { createApp, MIN_RUN_INTERVAL_MS, SUBMIT_GRACE_MS } from '../src/app';
import { createPool, migrate, type Pool } from '../src/db';
import { RateLimiter } from '../src/rateLimit';

let pool: Pool;
let clock = 1_800_000_000_000;
let nextSeed = 42;
const now = () => clock;
const app = () =>
  createApp({
    pool,
    now,
    randomSeed: () => nextSeed,
    corsOrigins: ['http://localhost:8099'],
    limits: {
      register: new RateLimiter(1000, 60_000, now),
      runs: new RateLimiter(1000, 60_000, now),
      submit: new RateLimiter(1000, 60_000, now),
      read: new RateLimiter(1000, 60_000, now),
    },
  });

type Player = { playerId: string; pseudo: string; secret: string };
const auth = (p: Player) => ({ Authorization: `Bearer ${p.playerId}.${p.secret}`, 'Content-Type': 'application/json' });
const post = (a: ReturnType<typeof createApp>, path: string, body: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
  a.request(path, { method: 'POST', headers, body: JSON.stringify(body) });

async function register(a: ReturnType<typeof createApp>, pseudo: string): Promise<Player> {
  const res = await post(a, '/players', { pseudo });
  expect(res.status).toBe(201);
  return (await res.json()) as Player;
}
async function newRun(a: ReturnType<typeof createApp>, p: Player) {
  clock += MIN_RUN_INTERVAL_MS + 1;
  const res = await post(a, '/runs', {}, auth(p));
  expect(res.status).toBe(201);
  return (await res.json()) as { runId: string; seed: number };
}
const perfect = (seed: number, n: number): Tap[] => Array.from({ length: n }, (_, i) => [toolAt(seed, i), 100 + i * 100] as Tap);

beforeAll(async () => {
  pool = createPool(inject('databaseUrl'));
  await migrate(pool);
});
afterAll(async () => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE players, runs, best_scores CASCADE');
  nextSeed = 42;
});

describe('API classement', () => {
  it('migrate est idempotent', async () => {
    expect(await migrate(pool)).toEqual([]);
  });

  it('inscription : secret renvoyé une fois, haché en base, pseudo unique insensible à la casse', async () => {
    const a = app();
    const p = await register(a, 'Alice_1');
    expect(p.secret.length).toBeGreaterThan(30);
    const { rows } = await pool.query('SELECT secret_hash FROM players');
    expect(rows[0].secret_hash.toString('utf8')).not.toContain(p.secret);
    const dup = await post(a, '/players', { pseudo: 'alice_1' });
    expect(dup.status).toBe(409);
    expect(((await dup.json()) as { error: string }).error).toBe('pseudo_taken');
  });

  it('inscriptions concurrentes du même pseudo : une seule réussit', async () => {
    const a = app();
    const results = await Promise.all(Array.from({ length: 8 }, () => post(a, '/players', { pseudo: 'Race' })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  });

  it.each([
    ['trop court', { pseudo: 'ab' }],
    ['trop long', { pseudo: 'a'.repeat(17) }],
    ['caractères interdits', { pseudo: 'bad pseudo' }],
    ['unicode', { pseudo: 'jörd' }],
    ['champ en trop', { pseudo: 'okpseudo', admin: true }],
    ['pas une chaîne', { pseudo: 12345 }],
    ['réservé', { pseudo: 'Admin' }],
  ])('refuse un pseudo : %s', async (_n, body) => {
    expect((await post(app(), '/players', body)).status).toBe(400);
  });

  it('refuse un JSON invalide et un corps trop gros', async () => {
    const a = app();
    const bad = await a.request('/players', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' });
    expect(bad.status).toBe(400);
    const big = await a.request('/players', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pseudo: 'x'.repeat(40_000) }) });
    expect(big.status).toBe(413);
  });

  it('manche valide : score recalculé par le serveur, record, rang', async () => {
    const a = app();
    const p = await register(a, 'Bob');
    const run = await newRun(a, p);
    clock += 6_000;
    const res = await post(a, `/runs/${run.runId}/submit`, { taps: perfect(run.seed, 30) }, auth(p));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ score: 30, best: 30, rank: 1 });
  });

  it('un score déclaré par le client est ignoré (champ refusé)', async () => {
    const a = app();
    const p = await register(a, 'Cheater');
    const run = await newRun(a, p);
    clock += 6_000;
    const res = await post(a, `/runs/${run.runId}/submit`, { taps: perfect(run.seed, 5), score: 9999 }, auth(p));
    expect(res.status).toBe(400);
  });

  it('même manche soumise deux fois : 409, une seule prise en compte', async () => {
    const a = app();
    const p = await register(a, 'Dup');
    const run = await newRun(a, p);
    clock += 6_000;
    const body = { taps: perfect(run.seed, 10) };
    const [r1, r2, r3] = await Promise.all([1, 2, 3].map(() => post(a, `/runs/${run.runId}/submit`, body, auth(p))));
    const codes = [r1, r2, r3].map((r) => r.status).sort();
    expect(codes).toEqual([200, 409, 409]);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM best_scores');
    expect(rows[0].n).toBe(1);
  });

  it('le record ne baisse jamais (règle du maximum), un meilleur score le remplace', async () => {
    const a = app();
    const p = await register(a, 'Max');
    const r1 = await newRun(a, p);
    clock += 6_000;
    await post(a, `/runs/${r1.runId}/submit`, { taps: perfect(r1.seed, 40) }, auth(p));
    nextSeed = 77;
    const r2 = await newRun(a, p);
    clock += 6_000;
    const low = await (await post(a, `/runs/${r2.runId}/submit`, { taps: perfect(r2.seed, 10) }, auth(p))).json();
    expect(low).toMatchObject({ score: 10, best: 40 });
    nextSeed = 78;
    const r3 = await newRun(a, p);
    clock += 6_000;
    const high = await (await post(a, `/runs/${r3.runId}/submit`, { taps: perfect(r3.seed, 55) }, auth(p))).json();
    expect(high).toMatchObject({ score: 55, best: 55 });
  });

  it('journal rejoué sur la mauvaise graine ou falsifié → score recalculé, pas celui espéré', async () => {
    const a = app();
    const p = await register(a, 'Wrong');
    const run = await newRun(a, p);
    clock += 6_000;
    const res = await post(a, `/runs/${run.runId}/submit`, { taps: perfect(run.seed + 1, 30) }, auth(p));
    const body = (await res.json()) as { score: number };
    expect(res.status).toBe(200);
    expect(body.score).toBeLessThan(30);
  });

  it.each([
    ['tap trop rapproché', [[1, 100], [2, 110]], 422],
    ['outil inconnu', [[9, 100]], 422],
    ['temps hors manche', [[1, RANKED_DURATION_MS + 5]], 422],
    ['trop de taps', Array.from({ length: 450 }, (_, i) => [1, i * 20]), 422],
  ])('rejette : %s', async (_n, taps, status) => {
    const a = app();
    const p = await register(a, 'Rej' + status);
    const run = await newRun(a, p);
    clock += 9_000;
    const res = await post(a, `/runs/${run.runId}/submit`, { taps }, auth(p));
    expect(res.status).toBe(status);
    const again = await post(a, `/runs/${run.runId}/submit`, { taps: [] }, auth(p));
    expect(again.status).toBe(409); // une manche rejetée est consommée
  });

  it('refuse un journal plus long que le temps écoulé (soumis trop tôt)', async () => {
    const a = app();
    const p = await register(a, 'Early');
    const run = await newRun(a, p);
    clock += 500;
    const res = await post(a, `/runs/${run.runId}/submit`, { taps: perfect(run.seed, 60) }, auth(p));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe('log_longer_than_elapsed');
  });

  it('fenêtre de soumission courte : après durée + marge → 410', async () => {
    const a = app();
    const p = await register(a, 'Late');
    const run = await newRun(a, p);
    clock += RANKED_DURATION_MS + SUBMIT_GRACE_MS + 1;
    const res = await post(a, `/runs/${run.runId}/submit`, { taps: perfect(run.seed, 5) }, auth(p));
    expect(res.status).toBe(410);
  });

  it('une nouvelle manche expire la précédente ; manche d\'un autre joueur inaccessible', async () => {
    const a = app();
    const p = await register(a, 'First');
    const q = await register(a, 'Second');
    const r1 = await newRun(a, p);
    const r2 = await newRun(a, p);
    clock += 6_000;
    const old = await post(a, `/runs/${r1.runId}/submit`, { taps: [] }, auth(p));
    expect(old.status).toBe(409);
    const steal = await post(a, `/runs/${r2.runId}/submit`, { taps: [] }, auth(q));
    expect(steal.status).toBe(404);
  });

  it('émission de manches : intervalle minimal par joueur, multi-requêtes concurrentes', async () => {
    const a = app();
    const p = await register(a, 'Spam');
    clock += 10_000;
    const res = await Promise.all(Array.from({ length: 6 }, () => post(a, '/runs', {}, auth(p))));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.filter((r) => r.status === 429)).toHaveLength(5);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM runs WHERE status = 'issued'");
    expect(rows[0].n).toBe(1);
  });

  it('authentification : secret faux, absent ou mal formé → 401', async () => {
    const a = app();
    const p = await register(a, 'Auth');
    for (const headers of [
      {},
      { Authorization: 'Bearer nope' },
      { Authorization: `Bearer ${p.playerId}.${'x'.repeat(43)}` },
      { Authorization: `Bearer 00000000-0000-0000-0000-000000000000.${p.secret}` },
    ]) {
      expect((await post(a, '/runs', {}, headers as Record<string, string>)).status).toBe(401);
    }
  });

  it('classement public : pseudo + record + rang, sans identifiant ni secret ; égalité = le plus ancien devant', async () => {
    const a = app();
    const names = ['Zed', 'Amy', 'Kim'];
    const scores = [20, 20, 35];
    for (let i = 0; i < names.length; i++) {
      const p = await register(a, names[i]);
      nextSeed = 100 + i;
      const run = await newRun(a, p);
      clock += 6_000;
      await post(a, `/runs/${run.runId}/submit`, { taps: perfect(run.seed, scores[i]) }, auth(p));
    }
    const res = await a.request('/leaderboard');
    const body = (await res.json()) as { entries: { rank: number; pseudo: string; best: number }[] };
    expect(body.entries).toEqual([
      { rank: 1, pseudo: 'Kim', best: 35 },
      { rank: 2, pseudo: 'Zed', best: 20 },
      { rank: 3, pseudo: 'Amy', best: 20 },
    ]);
    const raw = JSON.stringify(body);
    expect(raw).not.toMatch(/secret|player|id"/i);
    const lim = await a.request('/leaderboard?limit=1');
    expect(((await lim.json()) as { entries: unknown[] }).entries).toHaveLength(1);
  });

  it('égalité parfaite (même score, même instant) : même rang dans le classement et /me', async () => {
    const a = app();
    const players: Player[] = [];
    for (const name of ['Tie_B', 'Tie_A', 'Tie_C']) players.push(await register(a, name));
    const instant = new Date(clock);
    for (const p of players) {
      const { rows } = await pool.query(
        "INSERT INTO runs (player_id, rules_version, seed, status, score) VALUES ($1, 'ranked-v1', 1, 'submitted', 20) RETURNING id",
        [p.playerId]
      );
      await pool.query("INSERT INTO best_scores VALUES ($1, 'ranked-v1', 20, $2, $3)", [p.playerId, rows[0].id, instant]);
    }
    const board = (await (await a.request('/leaderboard')).json()) as { entries: { rank: number; pseudo: string }[] };
    expect(board.entries.map((e) => e.rank)).toEqual([1, 2, 3]);
    for (const p of players) {
      const me = (await (await a.request('/me', { headers: auth(p) })).json()) as { rank: number };
      expect(me.rank).toBe(board.entries.find((e) => e.pseudo === p.pseudo)!.rank);
    }
  });

  it('limit du classement : entier 1..50 uniquement, sinon 400 invalid_limit (jamais 500)', async () => {
    const a = app();
    for (const bad of ['1.5', '0', '-1', '51', '1e2', 'abc', '', '%201', '1%20', '99999999999999999999', '0x10', '1,5', '١٢']) {
      const res = await a.request(`/leaderboard?limit=${bad}`);
      expect([bad, res.status]).toEqual([bad, 400]);
      expect(await res.json()).toEqual({ error: 'invalid_limit' });
    }
    for (const good of ['1', '50', '007']) {
      expect([good, (await a.request(`/leaderboard?limit=${good}`)).status]).toEqual([good, 200]);
    }
    expect((await a.request('/leaderboard')).status).toBe(200);
  });

  it('verrouillage : une émission qui tient le verrou joueur ne bloque pas en interblocage une soumission (premier record)', async () => {
    const a = app();
    const p = await register(a, 'Locker');
    const run = await newRun(a, p);
    clock += 6_000;
    // Simule une émission en cours : transaction externe qui détient le verrou joueur.
    const issuing = await pool.connect();
    try {
      await issuing.query('BEGIN');
      await issuing.query('SELECT 1 FROM players WHERE id = $1 FOR UPDATE', [p.playerId]);
      const submit = post(a, `/runs/${run.runId}/submit`, { taps: perfect(run.seed, 20) }, auth(p));
      // On attend qu'une requête soit réellement bloquée sur un verrou Postgres.
      for (let i = 0; i < 100; i++) {
        const { rows } = await pool.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()"
        );
        if (rows[0].n > 0) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      // … puis l'émission fait ses mises à jour de manches : ne doit PAS s'interbloquer avec la soumission.
      await issuing.query("UPDATE runs SET status = 'expired' WHERE player_id = $1 AND status = 'issued'", [p.playerId]);
      await issuing.query('COMMIT');
      const res = await submit;
      expect([200, 409]).toContain(res.status); // l'émission a expiré la manche : 409 attendu, surtout pas 500
      expect(res.status).toBe(409);
    } finally {
      await issuing.query('ROLLBACK').catch(() => undefined);
      issuing.release();
    }
  });

  it('verrouillage : émissions et premières soumissions concurrentes de nombreux joueurs → jamais de 500', async () => {
    const a = app();
    const players: Player[] = [];
    const runs: { runId: string; seed: number }[] = [];
    for (let i = 0; i < 12; i++) {
      const p = await register(a, `Conc_${i}`);
      players.push(p);
      nextSeed = 500 + i;
      const res = await post(a, '/runs', {}, auth(p)); // 1re manche du joueur : pas d'intervalle à respecter
      expect(res.status).toBe(201);
      runs.push((await res.json()) as { runId: string; seed: number });
    }
    clock += 6_000;
    const outcomes = await Promise.all(
      players.flatMap((p, i) => [
        Promise.resolve(post(a, `/runs/${runs[i].runId}/submit`, { taps: perfect(runs[i].seed, 15) }, auth(p))).then((r) => ['submit', r.status] as const),
        Promise.resolve(post(a, '/runs', {}, auth(p))).then((r) => ['runs', r.status] as const),
      ])
    );
    for (const [kind, status] of outcomes) {
      expect(status, kind).not.toBe(500);
      expect(kind === 'runs' ? [201] : [200, 409]).toContain(status);
    }
    expect(outcomes.filter(([k]) => k === 'runs').every(([, s]) => s === 201)).toBe(true);
  });

  it('/me : rang du joueur, 401 sans jeton', async () => {
    const a = app();
    const p = await register(a, 'MeMe');
    expect((await a.request('/me')).status).toBe(401);
    const me = await a.request('/me', { headers: auth(p) });
    expect(await me.json()).toEqual({ pseudo: 'MeMe', best: 0, rank: null });
  });

  it('limite de débit : 429 quand le quota est dépassé', async () => {
    const strict = createApp({ pool, now, limits: { register: new RateLimiter(2, 60_000, now) } });
    expect((await post(strict, '/players', { pseudo: 'Rate1' })).status).toBe(201);
    expect((await post(strict, '/players', { pseudo: 'Rate2' })).status).toBe(201);
    expect((await post(strict, '/players', { pseudo: 'Rate3' })).status).toBe(429);
  });

  it('CORS : origine autorisée seulement ; /health et /rules', async () => {
    const a = app();
    const ok = await a.request('/rules', { headers: { Origin: 'http://localhost:8099' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:8099');
    const ko = await a.request('/rules', { headers: { Origin: 'http://evil.example' } });
    expect(ko.headers.get('access-control-allow-origin')).toBeNull();
    expect(await (await a.request('/health')).json()).toEqual({ ok: true });
    expect(await ok.json()).toMatchObject({ rulesVersion: 'ranked-v1', durationMs: 10000 });
  });
});
