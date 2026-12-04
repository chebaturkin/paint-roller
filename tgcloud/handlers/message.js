import { api } from 'sdk';
import { BOT } from '../lib/config.js';

export default async function message(update) {
  if (update.chat?.type !== 'private' || !/^\/start(?:\s|$)/.test(update.text ?? '')) return;
  await api.sendMessage({
    chat_id: update.chat.id,
    text: 'Веди валик за меткой и напечатай плакат за 12 секунд.',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть Валик', url: `https://t.me/${BOT}?startapp` }]] }
  });
}
