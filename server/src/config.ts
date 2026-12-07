export type Config = {
  databaseUrl: string;
  port: number;
  corsOrigins: string[];
  trustProxy: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL est requis');
  return {
    databaseUrl,
    port: Number(env.PORT ?? 8787),
    // Origines web autorisées (CORS), séparées par des virgules. Vide = aucune (l'appli native n'en a pas besoin).
    corsOrigins: (env.CORS_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    // À activer seulement derrière un proxy de confiance (Traefik/Dokploy) : l'IP vient de X-Forwarded-For.
    trustProxy: env.TRUST_PROXY === '1',
  };
}
