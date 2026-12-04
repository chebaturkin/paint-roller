import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_AGE_SECONDS = 3600;
const ALLOWED_CLOCK_SKEW_SECONDS = 60;
const MAX_INIT_DATA_LENGTH = 18_000;

export function createTelegramAuth(token) {
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  return (initData, now) => {
    if (typeof initData !== 'string' || initData.length > MAX_INIT_DATA_LENGTH) return null;
    const fields = new URLSearchParams(initData);
    const names = [...fields.keys()];
    if (new Set(names).size !== names.length) return null;
    const hash = fields.get('hash') ?? '';
    if (!/^[\da-f]{64}$/.test(hash)) return null;
    fields.delete('hash');
    fields.sort();
    const message = [...fields].map(([name, value]) => `${name}=${value}`).join('\n');
    const expected = createHmac('sha256', key).update(message).digest();
    if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;

    const rawDate = fields.get('auth_date') ?? '';
    if (!/^\d{1,15}$/.test(rawDate)) return null;
    const authDate = Number(rawDate);
    const age = Math.floor(now / 1000) - authDate;
    if (age > MAX_AGE_SECONDS || age < -ALLOWED_CLOCK_SKEW_SECONDS) return null;
    try {
      const user = JSON.parse(fields.get('user'));
      if (!Number.isSafeInteger(user?.id) || user.id < 1) return null;
      return { player: user.id, start: fields.get('start_param') ?? '' };
    } catch {
      return null;
    }
  };
}
