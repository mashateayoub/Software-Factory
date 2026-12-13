import 'reflect-metadata';
import { Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import { MAX_REQUEST_BYTES } from '@factory/contracts';
import { CONTROLLERS } from './controllers.js';
import type { Container } from './container.js';
import { FactoryExceptionFilter, TokenGuard } from './http.js';
import { FACTORY_VERSION } from './version.js';
import { BUS, CONTAINER, SERVICE } from './tokens.js';

@Module({})
class AppModule {
  static forRoot(c: Container): DynamicModule {
    return {
      module: AppModule,
      controllers: CONTROLLERS,
      providers: [
        { provide: CONTAINER, useValue: c },
        { provide: SERVICE, useValue: c.service },
        { provide: BUS, useValue: c.bus },
      ],
    };
  }
}

export async function createApp(
  c: Container,
  opts: { token?: string; logger?: boolean; dashboardDir?: string } = {},
): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(c), {
    logger: opts.logger === false ? false : ['error', 'warn', 'log'],
  });
  app.useBodyParser('json', { limit: MAX_REQUEST_BYTES });
  // Sent with every answer, so a command-line client of another version can say so.
  app.use((_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.setHeader('x-factory-version', FACTORY_VERSION);
    next();
  });
  app.useGlobalFilters(new FactoryExceptionFilter());
  app.useGlobalGuards(new TokenGuard(opts.token));
  mountDashboard(app, opts.dashboardDir);
  app.enableShutdownHooks();
  return app;
}

const DEFAULT_DASHBOARD_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist');

/**
 * Serve the built dashboard (apps/web/dist) at /ui on the same origin as the API: no CORS, and the
 * dashboard sends the same bearer token as any client. Static files carry no data; every data
 * request still goes through the API's guard.
 */
function mountDashboard(app: INestApplication, dir = DEFAULT_DASHBOARD_DIR) {
  if (!existsSync(join(dir, 'index.html'))) return;
  const http = app.getHttpAdapter().getInstance() as express.Express;
  http.use('/ui', express.static(dir, { index: false, maxAge: '1h' }));
  http.get(/^\/ui(\/.*)?$/, (_req: express.Request, res: express.Response) =>
    res.sendFile(join(dir, 'index.html')),
  );
  http.get('/', (_req: express.Request, res: express.Response) => res.redirect('/ui/'));
}
