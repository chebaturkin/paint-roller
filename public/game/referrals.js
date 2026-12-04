import { transport } from './runtime.js';
import { telegramCall } from './telegram.js';

async function nodeCall(initData, action, data = {}) {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 3800);
  try {
    const response = await fetch(new URL('../api/action', import.meta.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData, action, data }),
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error('Не удалось сохранить результат'), { code: result?.code });
    return result;
  } finally {
    clearTimeout(deadline);
  }
}

export function createReferralClient(client) {
  if (!client?.initData) return null;
  if (transport === 'node') return (action, data) => nodeCall(client.initData, action, data);
  if (transport === 'serverless' && client.Serverless?.call) return (action, data) => telegramCall(client, action, data);
  return null;
}
