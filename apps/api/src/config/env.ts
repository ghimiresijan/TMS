export interface AppEnv {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  corsOrigins: string[];
  setupToken?: string;
  uploadDir: string;
}

export function loadEnv(src: NodeJS.ProcessEnv = process.env): AppEnv {
  const missing = ['DATABASE_URL', 'JWT_SECRET'].filter((k) => !src[k]);
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  const jwtSecret = src.JWT_SECRET as string;
  if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
  if (/CHANGE_ME/i.test(jwtSecret) && src.NODE_ENV === 'production')
    throw new Error('JWT_SECRET is still the placeholder value');
  return {
    nodeEnv: src.NODE_ENV ?? 'development',
    port: Number(src.PORT ?? 4000),
    databaseUrl: src.DATABASE_URL as string,
    jwtSecret,
    accessTtlSeconds: Number(src.ACCESS_TOKEN_TTL_SECONDS ?? 900),
    refreshTtlDays: Number(src.REFRESH_TOKEN_TTL_DAYS ?? 14),
    setupToken: src.SETUP_TOKEN || undefined,
    uploadDir: src.UPLOAD_DIR || './uploads',
    corsOrigins: (src.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}
export const APP_ENV = Symbol('APP_ENV');
