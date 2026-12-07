import { serve } from '@hono/node-server';
import { createApp } from './app';
import { loadConfig } from './config';
import { createPool, migrate } from './db';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
const applied = await migrate(pool);
if (applied.length) console.log('migrations appliquées :', applied.join(', '));

const app = createApp({ pool, corsOrigins: config.corsOrigins, trustProxy: config.trustProxy });
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`API classement en écoute sur :${info.port}`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => void pool.end().then(() => process.exit(0)));
  });
}
