import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { CONTROLLERS } from '../src/controllers.js';
import { openApiDocument } from '../src/openapi.js';

/** Every route the controllers serve, as `METHOD /path/{id}`. */
function served(): string[] {
  return CONTROLLERS.flatMap((c) => {
    const base = String(Reflect.getMetadata('path', c));
    const own = c.prototype as unknown as Record<string, unknown>;
    return Object.getOwnPropertyNames(own)
      .filter((n) => n !== 'constructor')
      .flatMap((name) => {
        const handler = own[name] as object;
        const path = Reflect.getMetadata('path', handler) as string | undefined;
        if (path === undefined) return [];
        const method = RequestMethod[Reflect.getMetadata('method', handler) as number];
        const full = `/${base}/${path}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
        return [`${method} ${full.replace(/:(\w+)/g, '{$1}')}`];
      });
  }).sort();
}

describe('the API description', () => {
  it('names every route, and no route that does not exist', () => {
    const paths = (openApiDocument() as { paths: Record<string, Record<string, unknown>> }).paths;
    const described = Object.entries(paths).flatMap(([p, methods]) =>
      Object.keys(methods).map((m) => `${m.toUpperCase()} ${p}`),
    );
    const about = ['GET /openapi.json', 'GET /docs']; // the description itself
    expect(described.sort()).toEqual(served().filter((r) => !about.includes(r)));
  });
});
