import { api } from 'sdk';
import { BOT } from '../lib/config.js';

export default async function message(update) {
  if (update.chat?.type !== 'private' || !/^\/start(?:\s|$)/.test(update.text ?? '')) return;
  await api.sendMessage({
    chat_id: update.chat.id,
    text: 'Поставь три оттиска. Чем дольше держишь палец, тем шире расходится краска.',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть Hold to Print', url: `https://t.me/${BOT}?startapp` }]] }
  });
}
