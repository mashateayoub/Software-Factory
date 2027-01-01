import { RuleError } from './errors.js';

const STATUS = { NOT_FOUND: 404, INVALID: 400, DUPLICATE: 409, WRONG_STATE: 409 };

/** Routes are `[method, '/path/:id', handler]`. */
export function createRouter(routes) {
  const table = routes.map(([method, path, handler]) => ({
    method,
    pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`),
    handler,
  }));
  return ({ method, path, query = {}, body }) => {
    for (const route of table) {
      const match = route.method === method && route.pattern.exec(path);
      if (!match) continue;
      try {
        return {
          status: method === 'POST' ? 201 : 200,
          body: route.handler({ ...match.groups }, { query, body }),
        };
      } catch (error) {
        if (!(error instanceof RuleError)) throw error;
        return { status: STATUS[error.code] ?? 422, body: { code: error.code, message: error.message } };
      }
    }
    return { status: 404, body: { code: 'NO_ROUTE', message: `${method} ${path}` } };
  };
}
