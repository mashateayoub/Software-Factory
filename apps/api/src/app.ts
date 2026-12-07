import 'reflect-metadata';
import { Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { CONTROLLERS } from './controllers.js';
import type { Container } from './container.js';
import { FactoryExceptionFilter, TokenGuard } from './http.js';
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
  opts: { token?: string; logger?: boolean } = {},
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.forRoot(c), {
    logger: opts.logger === false ? false : ['error', 'warn', 'log'],
  });
  app.useGlobalFilters(new FactoryExceptionFilter());
  app.useGlobalGuards(new TokenGuard(opts.token));
  app.enableShutdownHooks();
  return app;
}
