import { createApp } from './app.js';
import { createContainer } from './container.js';

try {
  process.loadEnvFile('.env');
} catch {
  /* environment provided externally */
}

const container = createContainer();
const app = await createApp(container, { token: process.env.FACTORY_API_TOKEN || undefined });
const port = Number(process.env.FACTORY_API_PORT ?? 3100);
const host = process.env.FACTORY_API_HOST ?? '127.0.0.1';
await app.listen(port, host);
if (process.env.FACTORY_WORKER !== '0') container.worker.start();
console.log(
  `factory api listening on http://${host}:${port} (worker ${process.env.FACTORY_WORKER === '0' ? 'disabled' : container.worker.owner})`,
);

const shutdown = async () => {
  await container.close();
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
