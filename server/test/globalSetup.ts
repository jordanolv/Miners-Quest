import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

/**
 * Postgres jetable pour les tests :
 *  - si TEST_DATABASE_URL est défini (ex. docker-compose.test.yml), on l'utilise tel quel ;
 *  - sinon on démarre un vrai Postgres embarqué (binaire officiel via embedded-postgres)
 *    sur un port libre, dans un dossier temporaire supprimé à la fin.
 */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

export default async function setup(project: TestProject) {
  if (process.env.TEST_DATABASE_URL) {
    project.provide('databaseUrl', process.env.TEST_DATABASE_URL);
    return;
  }
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = mkdtempSync(join(tmpdir(), 'mq-pg-'));
  const port = await freePort();
  const password = randomBytes(16).toString('hex'); // aléatoire : aucun mot de passe fixe dans le dépôt
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'mq',
    password,
    port,
    persistent: false,
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('mq_test');
  project.provide('databaseUrl', `postgres://mq:${password}@127.0.0.1:${port}/mq_test`);
  return async () => {
    await pg.stop();
    rmSync(dir, { recursive: true, force: true });
  };
}

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}
