// Prisma CLI configuration (replaces the deprecated `prisma` key in package.json).
// With a config file, the CLI no longer loads .env by itself, so do it here when the file exists;
// variables already set in the environment (Docker, CI) take precedence.
import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
});
