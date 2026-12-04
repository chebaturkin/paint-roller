import { createHmac } from 'node:crypto';

export const TEST_TOKEN = 'fixture-token-for-local-tests';

export function signedTelegram(player, { now = Date.now(), start, token = TEST_TOKEN } = {}) {
  const fields = {
    query_id: `fixture+${player}/a`,
    user: JSON.stringify({ id: player, first_name: 'Тест & +', language_code: 'ru' }),
    auth_date: String(Math.floor(now / 1000)),
    signature: 'fixture-third-party-signature'
  };
  if (start !== undefined) fields.start_param = start;
  const data = Object.keys(fields).sort().map((key) => `${key}=${fields[key]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(data).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}
