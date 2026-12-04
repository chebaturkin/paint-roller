import { DURATION, EMPTY, PERIOD, ROWS, clamp, createEdition, measureRow, normalizeSeed, realRound, scoreTrace } from './engine.js';
import { createPress, trackPoint } from './press.js';
import { connectTelegram, expectTelegramClient, hasInvite } from './telegram.js';
import { createReferralClient } from './referrals.js';
import { transport } from './runtime.js';

const view = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
const CLEAN_ROWS = 14;
const CLEAN_FEEDBACK_MS = 760;
const defaultSeeds = ['50415042', '50415043', '50415044'];
const search = new URL(location.href).searchParams;
const linkedSeed = normalizeSeed(search.get('edition'));
const rawScore = search.get('score');
let browserChallenge = linkedSeed && /^(?:100|[1-9]?[0-9])$/.test(rawScore ?? '') ? Number(rawScore) : null;
let nativeChallenge = null;
let launchPending = transport !== 'demo' && expectTelegramClient;
let remoteCode = null;
let telegram = null;
let referral = null;
let edition = createEdition(linkedSeed ?? defaultSeeds[0]);
let press = null;
let round = null;
let state = 'ready';
let animation;
let noticeTimer;
let audioOn = false;
let audioContext = null;
let audioBuffer = null;
let pointer = null;
let keys = new Set();
let cursor = .5;
let lastPressSound = 0;
let stopped = false;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function announce(message) {
  clearTimeout(noticeTimer);
  view.notice.hidden = false;
  view.notice.textContent = message;
  noticeTimer = setTimeout(() => { view.notice.hidden = true; }, 3700);
}

function setState(next) {
  state = next;
  document.body.dataset.state = next;
  document.body.removeAttribute('data-contact');
  document.body.removeAttribute('data-clean');
  view.intro.hidden = next !== 'ready';
  view.play.hidden = next !== 'playing' && next !== 'paused';
  view['pause-panel'].hidden = next !== 'paused';
  view.press.hidden = next === 'result';
  view.impression.hidden = next !== 'result';
  view.result.hidden = next !== 'result';
  view.pause.disabled = next === 'paused';
  view['machine-state'].textContent = { ready: 'Станок готов', playing: 'Прижми валик', paused: 'Станок на паузе', result: 'Печать завершена' }[next];
}

function refreshProgress(elapsed) {
  const progress = Math.floor(elapsed / DURATION * 100);
  const seconds = Math.ceil((DURATION - elapsed) / 1000);
  view.progress.setAttribute('aria-valuenow', progress);
  view.progress.style.setProperty('--progress', `${progress}%`);
  view.timer.textContent = `0:${String(seconds).padStart(2, '0')}`;
}

function updateIntro() {
  const invite = Boolean(nativeChallenge || browserChallenge !== null);
  document.body.toggleAttribute('data-invite', invite);
  view['intro-label'].hidden = !invite;
  view['edition-picker'].hidden = invite;
  if (!invite) {
    view['intro-text'].textContent = 'Прижми валик. Через 12 секунд сможешь скачать оттиск.';
    return;
  }
  if (nativeChallenge?.own) {
    view['intro-tag'].textContent = 'Твой тираж';
    view['intro-text'].textContent = 'Напечатай тот же плакат ещё раз.';
    return;
  }
  view['intro-tag'].textContent = nativeChallenge ? 'Один тираж на двоих' : 'Повтор из веб-демо';
  view['intro-text'].textContent = 'Напечатай тот же плакат за 12 секунд и сравни свой результат.';
}

function prepare(seed) {
  edition = createEdition(seed);
  press = createPress(view.press, edition);
  press.preview();
  view['edition-code'].textContent = `Лист ${edition.seed.slice(-4).toUpperCase()}`;
  view['edition-name'].textContent = edition.poster.name;
  for (const button of document.querySelectorAll('[data-edition]')) {
    button.setAttribute('aria-pressed', Number(button.dataset.edition) === edition.posterIndex);
  }
  updateIntro();
  refreshProgress(0);
}

function rumble(event) {
  if (reducedMotion.matches) return;
  if (event === 'finish') telegram?.HapticFeedback?.notificationOccurred?.('success');
  else telegram?.HapticFeedback?.impactOccurred?.('light');
}

function setupSound() {
  try {
    const SoundContext = window.AudioContext ?? window.webkitAudioContext;
    audioContext ??= new SoundContext();
    if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {});
    if (audioBuffer) return;
    audioBuffer = audioContext.createBuffer(1, Math.floor(audioContext.sampleRate * .072), audioContext.sampleRate);
    const noise = audioBuffer.getChannelData(0);
    for (let index = 0; index < noise.length; index++) {
      noise[index] = (Math.random() * 2 - 1) * (1 - index / noise.length) ** 2;
    }
  } catch {
    audioOn = false;
  }
}

function tickSound() {
  if (!audioOn || !audioBuffer || audioContext.state !== 'running') return;
  const source = audioContext.createBufferSource();
  const filter = audioContext.createBiquadFilter();
  const volume = audioContext.createGain();
  source.buffer = audioBuffer;
  filter.type = 'lowpass';
  filter.frequency.value = 670 + 310 * cursor;
  volume.gain.value = .25;
  source.connect(filter).connect(volume).connect(audioContext.destination);
  source.start();
}

function begin() {
  if (launchPending || (state !== 'ready' && state !== 'result')) return false;
  prepare(edition.seed);
  cursor = .5;
  pointer = null;
  keys.clear();
  lastPressSound = 0;
  view['share-panel'].hidden = true;
  view.comparison.hidden = true;
  view.challenge.disabled = false;
  remoteCode = null;
  round = {
    trace: Array(ROWS).fill(EMPTY), edition: edition.seed, elapsed: 0, index: 0, lastFrame: performance.now(),
    cleanRows: 0, cleanUntil: 0,
    ticket: referral?.('open', { seed: edition.seed }).catch(() => null) ?? Promise.resolve(null)
  };
  press.frame({ index: 0, cursor, pressing: false, reduced: reducedMotion.matches });
  setState('playing');
  view.press.focus({ preventScroll: true });
  tickSound();
  rumble('begin');
  animation = requestAnimationFrame(step);
  return true;
}

function isPressing() {
  return Boolean(pointer || keys.has('Space'));
}

function updatePressure(pressing) {
  const clean = pressing && round.cleanUntil > round.elapsed;
  if (document.body.hasAttribute('data-contact') === pressing && document.body.hasAttribute('data-clean') === clean) return;
  document.body.toggleAttribute('data-contact', pressing);
  document.body.toggleAttribute('data-clean', clean);
  const contactLabel = pressing ? 'Валик прижат' : 'Прижми валик';
  view['machine-state'].textContent = clean ? 'Чистая проводка' : contactLabel;
}

function stampRow(point) {
  const { index } = round;
  round.trace[index] = point;
  const { fit, spill } = measureRow(edition, index, point);
  round.cleanRows = fit >= .96 && spill === 0 ? round.cleanRows + 1 : 0;
  if (round.cleanRows === CLEAN_ROWS) {
    round.cleanUntil = round.elapsed + CLEAN_FEEDBACK_MS;
    rumble('stroke');
  }
  press.stamp(index, point);
  round.index++;
}

function step(now) {
  if (state !== 'playing') return;
  if (document.hidden || stopped) { pause(); return; }
  const delta = Math.min(110, Math.max(0, now - round.lastFrame));
  round.lastFrame = now;
  round.elapsed = Math.min(DURATION, round.elapsed + delta);
  const direction = Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'));
  if (direction) cursor = clamp(cursor + direction * delta * .00068, 0, 1);
  const pressing = isPressing();
  if (!pressing) { round.cleanRows = 0; round.cleanUntil = 0; }
  const until = Math.floor(round.elapsed / PERIOD);
  const point = pressing ? Math.round(cursor * 1000) : EMPTY;
  while (round.index < until) stampRow(point);
  updatePressure(pressing);
  if (pressing && now - lastPressSound > 225) {
    tickSound();
    lastPressSound = now;
  }
  refreshProgress(round.elapsed);
  if (round.elapsed >= DURATION) { finish(); return; }
  press.frame({ index: round.index, pressing, cursor, reduced: reducedMotion.matches });
  animation = requestAnimationFrame(step);
}

function clearInput() {
  pointer = null;
  keys.clear();
}

function pause() {
  if (state !== 'playing') return;
  cancelAnimationFrame(animation);
  clearInput();
  round.cleanRows = 0;
  round.cleanUntil = 0;
  setState('paused');
  if (!document.hidden && !stopped) view.resume.focus({ preventScroll: true });
}

function resume() {
  if (state !== 'paused' || document.hidden || stopped) return;
  round.lastFrame = performance.now();
  setState('playing');
  view.press.focus({ preventScroll: true });
  animation = requestAnimationFrame(step);
}

function showComparison(text) {
  view.comparison.textContent = text;
  view.comparison.hidden = !text;
}

async function completeRemote(done) {
  const ticket = await done.ticket;
  if (!ticket?.runId) return null;
  const input = { runId: ticket.runId, trace: done.trace };
  try {
    return await referral('finish', input);
  } catch (error) {
    if (error.code !== 'EARLY_ROUND') return null;
    await new Promise((resolve) => setTimeout(resolve, 1250));
    return referral('finish', input).catch(() => null);
  }
}

function finish() {
  clearInput();
  const done = round;
  const score = scoreTrace(edition, done.trace);
  const played = realRound(done.trace);
  done.score = score.score;
  done.remote = played ? completeRemote(done) : Promise.resolve(null);
  view.score.textContent = score.score;
  view.printed.textContent = `${score.printed}%`;
  view.clean.textContent = `${score.clean}%`;
  view['result-label'].hidden = played;
  view.challenge.hidden = !played;
  view['challenge-label'].textContent = referral ? 'Вызвать друга' : 'Поделиться демо';
  const png = press.result().toDataURL('image/png');
  view.impression.src = png;
  view.impression.alt = `Напечатанный плакат «${edition.poster.name}»`;
  view.download.href = png;
  view.download.download = `valik-${edition.seed}.png`;
  setState('result');
  view['result-title'].focus({ preventScroll: true });
  rumble('finish');
  if (played && browserChallenge !== null) showComparison(`По ссылке ${browserChallenge} · у тебя ${score.score} · веб-демо`);
  if (!played || !referral) return;
  const responding = nativeChallenge && !nativeChallenge.own;
  if (responding) showComparison('Сохраняем результат…');
  void done.remote.then((saved) => {
    if (round !== done || state !== 'result') return;
    if (saved?.runId) {
      view.score.textContent = saved.score;
      done.score = saved.score;
    } else {
      view['challenge-label'].textContent = 'Поделиться демо';
    }
    if (!responding) return;
    if (saved?.comparison) {
      showComparison(`Автор вызова ${saved.comparison.ownerScore} · у тебя ${saved.score}`);
    } else {
      showComparison('Сравнение в Telegram не сохранилось. Можно сыграть снова.');
    }
  });
}

function controlX(event) {
  const rect = view.press.getBoundingClientRect();
  cursor = trackPoint((event.clientX - rect.left) / rect.width);
}

view.press.addEventListener('pointerdown', (event) => {
  if (event.isPrimary === false || event.button > 0 || pointer) return;
  if (state === 'ready' && !begin()) return;
  if (state !== 'playing') return;
  event.preventDefault();
  controlX(event);
  pointer = event.pointerId;
  try { view.press.setPointerCapture(event.pointerId); } catch { /* Synthetic input and old browser engines. */ }
});
view.press.addEventListener('pointermove', (event) => { if (pointer === event.pointerId) controlX(event); });
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  view.press.addEventListener(type, (event) => { if (pointer === event.pointerId) pointer = null; });
}
view.press.addEventListener('keydown', (event) => {
  if (!['Space', 'ArrowLeft', 'ArrowRight'].includes(event.code)) return;
  if (state === 'ready' && !begin()) return;
  if (state !== 'playing') return;
  event.preventDefault();
  keys.add(event.code);
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => { if (state === 'playing') pause(); });
window.addEventListener('pagehide', pause);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
document.addEventListener('keydown', (event) => {
  if (event.code !== 'Escape') return;
  if (state === 'playing') pause();
  else if (state === 'paused') resume();
});

view.start.addEventListener('click', begin);
view.rematch.addEventListener('click', begin);
view.pause.addEventListener('click', pause);
view.resume.addEventListener('click', resume);
view.sound.addEventListener('click', () => {
  audioOn = !audioOn;
  if (audioOn) setupSound();
  view.sound.setAttribute('aria-pressed', String(audioOn));
  view.sound.title = audioOn ? 'Звук включён' : 'Звук выключен';
  if (audioOn) tickSound();
});
for (const button of document.querySelectorAll('[data-edition]')) {
  button.addEventListener('click', () => prepare(defaultSeeds[Number(button.dataset.edition)]));
}
view.choose.addEventListener('click', () => {
  if (browserChallenge !== null || nativeChallenge) history.replaceState(null, '', location.pathname + location.hash);
  nativeChallenge = null;
  browserChallenge = null;
  prepare(edition.seed);
  setState('ready');
  view.start.focus({ preventScroll: true });
});

function showShare(url, verified) {
  view['share-label'].textContent = verified ? 'Ссылка на вызов в Telegram' : 'Ссылка на тираж в веб-демо';
  view['share-url'].value = url;
  view['share-panel'].hidden = false;
  view['check-share'].hidden = !verified;
  view['send-share'].hidden = typeof telegram?.openTelegramLink !== 'function';
}

function showDemoShare(done) {
  if (round !== done) return;
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('edition', done.edition);
  url.searchParams.set('score', String(done.score));
  view['challenge-label'].textContent = 'Поделиться демо';
  showShare(url.href, false);
}

view.challenge.addEventListener('click', async () => {
  const done = round;
  view.challenge.disabled = true;
  try {
    const saved = await done.remote;
    if (!saved?.runId) { showDemoShare(done); return; }
    const invite = await referral('share', { runId: saved.runId });
    if (round !== done) return;
    remoteCode = invite.code;
    showShare(invite.url, true);
  } catch {
    showDemoShare(done);
  } finally {
    view.challenge.disabled = false;
  }
});

view['check-share'].addEventListener('click', async () => {
  if (!remoteCode) return;
  try {
    const outcome = await referral('lookup', { code: remoteCode });
    if (outcome.friendScore == null) announce('Друг ещё не закончил этот оттиск.');
    else showComparison(`У тебя ${outcome.ownerScore} · ответ друга ${outcome.friendScore}`);
  } catch {
    announce('Не удалось получить ответ.');
  }
});
view['send-share'].addEventListener('click', () => {
  if (!view['share-url'].value) return;
  const target = new URL('https://t.me/share/url');
  target.searchParams.set('url', view['share-url'].value);
  telegram?.openTelegramLink?.(target.href);
});
view['copy-share'].addEventListener('click', async () => {
  const field = view['share-url'];
  try {
    await navigator.clipboard.writeText(field.value);
    announce('Ссылка скопирована');
  } catch {
    field.focus();
    field.select();
    announce('Скопируй выделенную ссылку');
  }
});

async function initialize() {
  prepare(edition.seed);
  await document.fonts?.load('800 85px Manrope', 'Валик Орбита Сигнал Прилив').then(() => {
    if (state === 'ready') prepare(edition.seed);
  }).catch(() => {});
}

view.start.disabled = launchPending;
void initialize();
void connectTelegram().then(async (client) => {
  telegram = client;
  if (!client) return;
  client.onEvent?.('deactivated', () => { stopped = true; pause(); });
  client.onEvent?.('activated', () => { stopped = false; });
  referral = createReferralClient(client);
  if (!referral || !hasInvite(client.initDataUnsafe?.start_param)) return;
  launchPending = true;
  view.start.disabled = true;
  try {
    const invite = await referral('lookup');
    if (!invite?.seed || state !== 'ready') return;
    nativeChallenge = invite;
    browserChallenge = null;
    prepare(invite.seed);
  } catch {
    announce('Этот тираж недоступен. Можно сыграть свой.');
  }
}).finally(() => { launchPending = false; view.start.disabled = false; });
