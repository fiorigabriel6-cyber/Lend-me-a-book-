const dotenv = require('dotenv');
const { z } = require('zod');

dotenv.config();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('*'),
  REMINDER_CRON: z.string().default('0 9 * * *'),
  ISBN_PROVIDER: z.enum(['openlibrary', 'google']).default('openlibrary'),
  GOOGLE_BOOKS_API_KEY: z.string().optional(),
  PRIVACY_RADIUS_METERS: z.coerce.number().positive().default(300),
  PRIVACY_MIN_METERS: z.coerce.number().positive().default(80),
  PRIVACY_MAX_METERS: z.coerce.number().positive().default(220)
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment variables');
}

module.exports = { env: parsed.data };
