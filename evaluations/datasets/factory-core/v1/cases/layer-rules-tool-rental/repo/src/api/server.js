import { createServer } from 'node:http';
import { createContainer } from './container.js';
import { handle } from './routes.js';

const container = createContainer(process.env.DATA_DIR ?? './data');

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let text = '';
  for await (const chunk of req) text += chunk;
  const { status, body } = await handle(container, {
    method: req.method,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    body: text ? JSON.parse(text) : undefined,
  });
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}).listen(Number(process.env.PORT ?? 8080));
