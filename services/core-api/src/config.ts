import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4100),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    FIREBASE_PROJECT_ID: z.string().min(1).default('siteon-47a8f'),
    BOOTSTRAP_ADMIN_EMAIL: z.string().email().optional(),
    BOOTSTRAP_ADMIN_NAME: z.string().min(1).max(120).default('NIRAI Initial Administrator'),
    BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12).optional(),
    MQTT_URL: z.string().default(''),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    INTEGRATION_HMAC_SECRET: z
      .string()
      .min(16, 'INTEGRATION_HMAC_SECRET must be at least 16 characters')
      .default('dev-only-hmac-secret-change-me'),
    JURISDICTION: z
      .string()
      .regex(/^[a-z0-9-]+$/, 'JURISDICTION must match ^[a-z0-9-]+$')
      .default('tn-chennai'),
    CORS_ORIGINS: z
      .string()
      .default(
        'http://localhost:3000,http://localhost:3001,http://localhost:4173,http://127.0.0.1:4173,http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080'
      ),
    AUTO_MIGRATE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    // TEMP: TOTP is disabled by default outside tests; set TOTP_ENABLED=true to re-enable.
    TOTP_ENABLED: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true'))
  })
  .superRefine((data, ctx) => {
    if (Boolean(data.BOOTSTRAP_ADMIN_EMAIL) !== Boolean(data.BOOTSTRAP_ADMIN_PASSWORD)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BOOTSTRAP_ADMIN_PASSWORD'],
        message: 'BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be configured together'
      });
    }
    if (data.NODE_ENV === 'production' && data.JWT_SECRET.includes('dev-only')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'Production JWT_SECRET must not use the dev placeholder'
      });
    }
    if (data.NODE_ENV === 'production' && data.INTEGRATION_HMAC_SECRET.includes('dev-only')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['INTEGRATION_HMAC_SECRET'],
        message: 'Production INTEGRATION_HMAC_SECRET must not use the dev placeholder'
      });
    }
  });

export type AppConfig = Omit<z.infer<typeof envSchema>, 'TOTP_ENABLED'> & {
  TOTP_ENABLED: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${details}`);
  }
  return {
    ...parsed.data,
    TOTP_ENABLED: parsed.data.TOTP_ENABLED ?? parsed.data.NODE_ENV === 'test'
  };
}
