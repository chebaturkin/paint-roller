import { db, EndpointError } from 'sdk';
import { createReferrals, PressError } from '../lib/referrals.js';
import { BOT } from '../lib/config.js';

const handle = createReferrals(db, { bot: BOT });

export default async function endpoint(input, ctx) {
  try {
    return await handle(input, { player: ctx.initData?.user?.id, start: ctx.initData?.start_param });
  } catch (error) {
    if (error instanceof PressError) throw new EndpointError('Не удалось выполнить действие', { code: error.code });
    throw error;
  }
}
