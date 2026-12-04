import { createServer } from 'node:http';
import { serveStatic } from '../server/static.mjs';

const port = Number(process.env.PORT ?? 5174);
createServer((request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    return serveStatic(request, response, pathname);
  } catch {
    return response.writeHead(400).end();
  }
}).listen(port, '127.0.0.1', () => process.stdout.write(`Hold to Print · http://127.0.0.1:${port}/\n`));
