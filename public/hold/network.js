import { telegramCall } from '../game/telegram.js';

export const isPrintInvite = value => typeof value === 'string' && /^h_[a-f0-9]{24}$/.test(value);

function withCode(code) {
  return Object.assign(new Error(code), { code });
}

async function unpack(response) {
  let body;
  try { body = await response.json(); } catch { throw withCode('UNAVAILABLE'); }
  if (!response.ok) throw withCode(body?.code ?? 'UNAVAILABLE');
  return body;
}

async function request(path, options) {
  const url = new URL(path, document.baseURI);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try { return await unpack(await fetch(url, { ...options, signal: controller.signal })); }
  finally { clearTimeout(timeout); }
}

export function createPrintNetwork(client, transport) {
  const signed = Boolean(client?.initData && (transport === 'node' || transport === 'serverless' && client.Serverless?.call));
  const publicRank = transport === 'node';

  async function call(action, data = {}) {
    if (!signed) throw withCode('UNAVAILABLE');
    const method = 'ink.' + action;
    if (transport === 'serverless') return telegramCall(client, method, data);
    return request('api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: client.initData, action: method, data })
    });
  }

  async function rank(sheet) {
    if (signed) {
      try { return await call('rank', { sheet }); }
      catch (error) { if (!publicRank || error.code !== 'UNAUTHENTICATED') throw error; }
    }
    if (!publicRank) throw withCode('UNAVAILABLE');
    return request('api/leaderboard?' + new URLSearchParams({ sheet }), { cache: 'no-store' });
  }

  async function today() {
    if (publicRank) return request('api/today', { cache: 'no-store' });
    return call('today');
  }

  return { signed, rankAvailable: signed || publicRank, call, rank, today };
}
