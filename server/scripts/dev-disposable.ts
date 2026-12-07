/**
 * Postgres JETABLE + API pour développer/tester le client sans rien installer ni déployer.
 * Base et données dans un dossier temporaire supprimé à l'arrêt (Ctrl+C).
 *
 *   npm run dev:disposable            # API sur http://localhost:8787
 *   CORS_ORIGINS=http://localhost:8081 PORT=8787 npm run dev:disposable
 *
 * Mot de passe de la base : aléatoire, généré à chaque lancement (rien de fixe dans le dépôt).
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import EmbeddedPostgres from 'embedded-postgres';
import { createApp } from '../src/app';
import { createPool, migrate } from '../src/db';

const dir = mkdtempSync(join(tmpdir(), 'mq-dev-pg-'));
const pgPort = Number(process.env.PG_PORT ?? 5544);
const pgPassword = randomBytes(16).toString('hex');
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'mq', password: pgPassword, port: pgPort, persistent: false });
await pg.initialise();
await pg.start();
await pg.createDatabase('mq_dev');
const pool = createPool(`postgres://mq:${pgPassword}@127.0.0.1:${pgPort}/mq_dev`);
await migrate(pool);

const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:8081,http://localhost:8099').split(',');
const app = createApp({ pool, corsOrigins });
const port = Number(process.env.PORT ?? 8787);
const server = serve({ fetch: app.fetch, port }, () => console.log(`API de dev sur http://localhost:${port} (Postgres jetable :${pgPort})`));

async function stop() {
  server.close();
  await pool.end();
  await pg.stop();
  rmSync(dir, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
