// Load .env for local test runs (CI provides real environment variables).
try {
  process.loadEnvFile('.env');
} catch {
  /* no .env file: rely on the environment */
}
