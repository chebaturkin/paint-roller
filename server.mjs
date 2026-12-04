import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOT } from './tgcloud/lib/config.js';
import { createImpressions } from './tgcloud/lib/impressions.js';
import { createReferrals, PressError } from './tgcloud/lib/referrals.js';
import { openStore } from './server/sqlite.mjs';
import { serveStatic } from './server/static.mjs';
import { createTelegramAuth } from './server/telegram-auth.mjs';

const MAX_BODY_BYTES = 32_768;
const referralStatus = {
  UNAUTHENTICATED: 401,
  UNKNOWN_INVITE: 404,
  UNKNOWN_ROUND: 404,
  EARLY_ROUND: 409,
  EXPIRED_ROUND: 409,
  INCOMPLETE_ROUND: 422,
  RATE_LIMITED: 429
};

class RequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function json(response, status, value, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  }).end(JSON.stringify(value));
}

function objectBody(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    request.resume();
    throw new RequestError(415, 'EXPECTED_JSON');
  }
  if (Number(request.headers['content-length']) > MAX_BODY_BYTES) {
    request.resume();
    throw new RequestError(413, 'REQUEST_TOO_LARGE');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) {
      request.resume();
      throw new RequestError(413, 'REQUEST_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!objectBody(body)) throw new Error();
    return body;
  } catch {
    throw new RequestError(400, 'INVALID_REQUEST');
  }
}

export function createValikServer({
  token, databasePath = ':memory:', clock = Date.now,
  botUsername = process.env.TELEGRAM_BOT_NAME || BOT
} = {}) {
  if (typeof token !== 'string' || token.length === 0) throw new Error('Для запуска нужен TELEGRAM_BOT_TOKEN.');
  const authenticate = createTelegramAuth(token);
  const db = openStore(databasePath);
  const referrals = createReferrals(db, { clock, bot: botUsername });
  const impressions = createImpressions(db, { clock, bot: botUsername });
  const server = createServer({ headersTimeout: 15_000, requestTimeout: 15_000 }, async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const { pathname, searchParams } = new URL(request.url, 'http://localhost');
      if (pathname === '/api/action') {
        if (request.method !== 'POST') return json(response, 405, { code: 'METHOD_NOT_ALLOWED' }, { Allow: 'POST' });
        const { initData, action, data = {} } = await readJson(request);
        const identity = authenticate(initData, clock());
        if (!identity) throw new RequestError(401, 'UNAUTHENTICATED');
        if (!objectBody(data)) throw new RequestError(400, 'INVALID_REQUEST');
        const handle = typeof action === 'string' && action.startsWith('ink.') ? impressions : referrals;
        return json(response, 200, await handle({ ...data, action }, identity));
      }
      if (pathname === '/api/leaderboard') {
        if (request.method !== 'GET') return json(response, 405, { code: 'METHOD_NOT_ALLOWED' }, { Allow: 'GET' });
        return json(response, 200, await impressions({ action: 'ink.rank', sheet: searchParams.get('sheet') }));
      }
      if (pathname === '/api/today') {
        if (request.method !== 'GET') return json(response, 405, { code: 'METHOD_NOT_ALLOWED' }, { Allow: 'GET' });
        return json(response, 200, await impressions({ action: 'ink.today' }));
      }
      if (pathname === '/game/runtime.js' && ['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
        return response.end(request.method === 'HEAD' ? undefined : "export const transport = 'node';\n");
      }
      return serveStatic(request, response, pathname);
    } catch (error) {
      if (error instanceof RequestError) return json(response, error.status, { code: error.message });
      if (error instanceof PressError) return json(response, referralStatus[error.code] ?? 400, { code: error.code });
      return json(response, 500, { code: 'INTERNAL_ERROR' });
    }
  });
  server.once('close', () => db.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const server = createValikServer({
    token: process.env.TELEGRAM_BOT_TOKEN,
    databasePath: process.env.VALIK_DATABASE_PATH ?? '.local/valik.sqlite'
  });
  const port = Number(process.env.PORT ?? 4181);
  const host = process.env.HOST ?? '127.0.0.1';
  server.listen(port, host, () => process.stdout.write(`Hold to Print · порт ${server.address().port}\n`));
  process.once('SIGINT', () => server.close());
  process.once('SIGTERM', () => server.close());
}
