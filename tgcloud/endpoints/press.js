import { db, EndpointError } from 'sdk';
import { createImpressions } from '../lib/impressions.js';
import { createReferrals, PressError } from '../lib/referrals.js';
import { BOT } from '../lib/config.js';

const referrals = createReferrals(db, { bot: BOT });
const impressions = createImpressions(db, { bot: BOT });

export default async function endpoint(input, ctx) {
  try {
    const handle = typeof input?.action === 'string' && input.action.startsWith('ink.') ? impressions : referrals;
    return await handle(input, { player: ctx.initData?.user?.id, start: ctx.initData?.start_param });
  } catch (error) {
    if (error instanceof PressError) throw new EndpointError('Не удалось выполнить действие', { code: error.code });
    throw error;
  }
}
