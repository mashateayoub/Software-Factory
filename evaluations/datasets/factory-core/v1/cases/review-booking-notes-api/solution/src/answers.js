export const ok = (body) => ({ status: 200, body });
export const created = (body) => ({ status: 201, body });
export const noContent = () => ({ status: 204 });
export const badRequest = (error) => ({ status: 400, body: { error } });
export const forbidden = (error) => ({ status: 403, body: { error } });
export const notFound = () => ({ status: 404, body: { error: 'not found' } });
export const notAllowed = () => ({ status: 405, body: { error: 'method not allowed' } });
