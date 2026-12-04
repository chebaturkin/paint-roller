import { connectTelegram, hasInvite } from '../game/telegram.js';
import { transport } from '../game/runtime.js';
import { BOARD, LEVELS, MAX_TRACE_MS, MEDALS, PALETTES, PRESS_COUNT, dailyKey, resolveSheet, traceTime } from './rules.js';
import { createSheetRenderer } from './render.js';
import { createPrintFeedback } from './feedback.js';
import { canUsePalette, firstUnfinished, impression, levelUnlocked, loadProfile, medalPoints, readInvite, recordImpression, saveProfile, syncProfile, writeInvite } from './profile.js';
import { createPrintNetwork, isPrintInvite } from './network.js';

const query = new URLSearchParams(location.search);
const launch = new URLSearchParams(location.hash.slice(1));
const initialStart = query.get('tgWebAppStartParam') ?? launch.get('tgWebAppStartParam') ??
  new URLSearchParams(launch.get('tgWebAppData') ?? '').get('start_param') ?? window.Telegram?.WebApp?.initDataUnsafe?.start_param;

function openClassic() {
  const url = new URL('./classic.html', location.href);
  url.search = location.search;
  url.hash = location.hash;
  location.replace(url.href);
}

if (hasInvite(initialStart) || /^[a-f0-9]{8}$/i.test(query.get('edition') ?? '')) openClassic();
else boot();

function boot() {
  const el = id => document.getElementById(id);
  const surface = el('surface');
  const renderer = createSheetRenderer(surface);
  const feedback = createPrintFeedback();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const profile = loadProfile();
  const sections = [...document.querySelectorAll('[data-panel]')];
  const formatDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'UTC' });
  const lastPrint = button('Последний оттиск', 'action');
  lastPrint.hidden = true;
  el('campaign-list').before(lastPrint);

  let telegram = null;
  let network = createPrintNetwork(null, transport);
  let localDay = dailyKey();
  let today = resolveSheet(localDay);
  let invite = null;
  let openingInvite = isPrintInvite(initialStart) && transport !== 'demo';
  let panel = 'play';
  let run;
  let result = null;
  let pressed = null;
  let pressFrame = 0;
  let replayFrame = 0;
  let replay = null;
  let analysis = false;
  let rankSequence = 0;
  let cursor = null;
  let issuedLink = null;

  function button(label, className = '') {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = label;
    if (className) item.className = className;
    return item;
  }

  function announce(message) {
    el('announcement').textContent = message;
  }

  function status(message) {
    el('input-status').textContent = message;
  }

  function updateMeter(count) {
    el('press-count').textContent = `${count} из ${PRESS_COUNT} прижимов`;
    el('press-progress').value = count;
    surface.dataset.count = count;
  }

  function paint({ trace = result?.item.trace ?? run.trace, preview = null, guides = !result, drawCursor = cursor } = {}) {
    renderer.render({
      sheet: run.sheet, trace, preview,
      palette: result?.item.palette ?? run.palette,
      analysis: Boolean(result && analysis && !replay),
      cursor: guides ? drawCursor : null, guides
    });
  }

  function inviteOnSheet(sheet) {
    return invite?.item.sheet === sheet.key ? invite : null;
  }

  function setHeading() {
    const { sheet } = run;
    const match = inviteOnSheet(sheet);
    el('sheet-kicker').textContent = match
      ? `${match.verified ? 'Вызов друга' : 'Веб-вызов'} · ${match.item.score} из 100`
      : sheet.date ? `Лист дня · ${formatDate.format(new Date(sheet.date + 'T00:00:00Z'))}`
        : `Лист ${sheet.key.slice(1)} из ${LEVELS.length}`;
    el('sheet-title').textContent = sheet.name;
    el('sheet-description').textContent = sheet.objective;
    const targets = sheet.shapes.map((shape, index) =>
      `Форма ${index + 1}, центр ${Math.round(shape.x / 10)}% слева и ${Math.round(shape.y / 10)}% сверху, ширина ${Math.round(shape.rx / 5)}%, высота ${Math.round(shape.ry / 5)}%`);
    el('paper-description').textContent = `Печатный лист «${sheet.name}». ${targets.join('. ')}. Стрелки перемещают курсор с шагом 2%. С Shift шаг 5%. Удерживай пробел и отпусти, чтобы поставить оттиск, или выбери параметры в разделе «Другой способ печатать».`;
    const best = profile.best[sheet.key];
    el('best').hidden = !best;
    el('best').textContent = best ? `Рекорд ${best.score}` : '';
  }

  function setPanel(name) {
    if (!sections.some(item => item.dataset.panel === name)) return;
    if (name !== 'play') {
      cancelPress();
      stopReplay();
    }
    panel = name;
    for (const control of sections) {
      const selected = control.dataset.panel === name;
      if (selected) control.setAttribute('aria-current', 'page');
      else control.removeAttribute('aria-current');
      el(control.getAttribute('aria-controls')).hidden = !selected;
    }
    if (name === 'campaign') showCampaign();
    if (name === 'daily') showDaily();
    if (name === 'rank') void showRank();
    if (name === 'collection') showCollection();
  }

  function setTicket(target) {
    if (!network.signed || target.ticket) return;
    target.ticket = network.call('open', { sheet: target.sheet.key }).catch(error => ({ error }));
  }

  function prepare(sheet, focus = false) {
    cancelPress();
    stopReplay();
    run = { sheet, trace: [], palette: profile.settings.palette, lastRelease: null, ticket: null };
    result = null;
    cursor = null;
    analysis = false;
    issuedLink = null;
    surface.dataset.phase = 'ready';
    surface.setAttribute('aria-describedby', 'print-instruction input-status');
    el('result').hidden = true;
    el('print-instruction').hidden = false;
    el('run-meta').hidden = false;
    el('manual').hidden = false;
    el('share-panel').hidden = true;
    el('analysis').setAttribute('aria-pressed', 'false');
    updateMeter(0);
    setHeading();
    paint();
    status(openingInvite ? 'Открываем лист вызова…' : '');
    setPanel('play');
    if (focus) surface.focus();
  }

  function beginPress(point, trigger) {
    if (result || pressed || openingInvite || panel !== 'play' || run.trace.length >= PRESS_COUNT) return false;
    const now = performance.now();
    setTicket(run);
    feedback.prime(profile.settings.sound);
    pressed = { ...point, trigger, start: now, lastDraw: -Infinity };
    surface.dataset.phase = 'holding';
    status('Отпусти, когда пятно заполнит контур.');
    animatePress(now);
    return true;
  }

  function animatePress(now) {
    if (!pressed) return;
    if (!reduced.matches || now - pressed.lastDraw >= 100) {
      pressed.lastDraw = now;
      paint({ preview: [pressed.x, pressed.y, Math.round(now - pressed.start), 0] });
    }
    pressFrame = requestAnimationFrame(animatePress);
  }

  function cancelPress() {
    if (!pressed) return;
    const trigger = pressed.trigger;
    cancelAnimationFrame(pressFrame);
    pressed = null;
    if (typeof trigger === 'number' && surface.hasPointerCapture?.(trigger)) surface.releasePointerCapture(trigger);
    surface.dataset.phase = 'ready';
    status('Прижим отменён. Выбери точку снова.');
    paint();
  }

  function endPress(trigger) {
    if (pressed?.trigger !== trigger) return;
    const { x, y, start } = pressed;
    cancelAnimationFrame(pressFrame);
    pressed = null;
    const now = performance.now();
    deposit(x, y, Math.round(now - start), start, now);
  }

  function deposit(x, y, held, start, now) {
    if (result || openingInvite || run.trace.length >= PRESS_COUNT) return;
    const available = MAX_TRACE_MS - traceTime(run.trace);
    const duration = Math.min(available, Math.max(0, held));
    const gap = run.lastRelease === null ? 0 : Math.min(available - duration, Math.max(0, Math.round(start - run.lastRelease)));
    run.trace.push([x, y, duration, gap]);
    run.lastRelease = now;
    updateMeter(run.trace.length);
    feedback.stamp({ ...profile.settings, telegram });
    if (run.trace.length === PRESS_COUNT) {
      finalize();
      return;
    }
    surface.dataset.phase = 'ready';
    status('Выбери следующую точку.');
    paint();
  }

  function note(item) {
    if (item.coverage >= 95 && item.clean >= 95) return 'Почти сплошная печать. Края чистые.';
    if (item.coverage < 80 && item.clean < 82) return 'Разбор покажет просветы и краску на полях.';
    if (item.clean < 86) return 'На залитых участках отпусти раньше или смести прижим.';
    if (item.coverage < 94) return 'Прижми ближе к просвету или подержи дольше.';
    return 'Распредели краску по контуру тремя прижимами.';
  }

  function finalize() {
    const item = impression(run.sheet, run.trace, run.palette);
    if (!item) return prepare(run.sheet);
    const record = recordImpression(profile, item);
    const stored = saveProfile(profile);
    showResult(item, { record, stored, played: run });
    if (network.signed) result.verification = submit(result);
  }

  function showResult(item, { record = false, stored = true, played = null } = {}) {
    result = { item, played, verified: null, busy: false, stored };
    surface.dataset.phase = 'result';
    surface.setAttribute('aria-describedby', 'result-title');
    analysis = false;
    el('analysis').setAttribute('aria-pressed', 'false');
    el('result').hidden = false;
    el('print-instruction').hidden = true;
    el('run-meta').hidden = true;
    el('manual').hidden = true;
    el('share-panel').hidden = true;
    el('retry-sync').hidden = true;
    el('remote-status').textContent = stored ? '' : 'Хранилище браузера недоступно. Можно скачать PNG.';
    el('result-title').textContent = record ? 'Новый рекорд' : played ? 'Оттиск готов' : 'Сохранённый оттиск';
    el('score').textContent = item.score;
    el('medal').textContent = MEDALS[item.medal].name;
    el('medal').dataset.medal = item.medal;
    el('coverage').textContent = item.coverage + '%';
    el('clean').textContent = item.clean + '%';
    el('result-advice').textContent = note(item);
    el('next-level').hidden = !nextLevel();
    el('save-png').download = `hold-to-print-${item.sheet}.png`;
    el('save-png').href = renderer.png({ sheet: run.sheet, trace: item.trace, palette: item.palette });
    setHeading();
    updateMeter(PRESS_COUNT);
    updateComparison();
    paint();
    el('result-title').focus();
  }

  function openSaved(item) {
    if (!item) return;
    prepare(resolveSheet(item.sheet));
    showResult(item);
  }

  function nextLevel() {
    const index = LEVELS.findIndex(level => level.key === run.sheet.key);
    const next = index >= 0 ? LEVELS[index + 1] : null;
    return next && levelUnlocked(profile, next.key) ? next : null;
  }

  function updateComparison() {
    const box = el('comparison');
    const match = inviteOnSheet(run.sheet);
    const past = result?.verified?.comparison;
    box.hidden = !result || !match && !past;
    if (box.hidden) {
      box.textContent = '';
      return;
    }
    const label = past ? 'Вызов подтверждён' : match.verified ? 'Вызов друга' : 'Веб-вызов';
    const score = past?.ownerScore ?? match.item.score;
    box.textContent = `${label} · У друга ${score}, у тебя ${result.item.score}`;
  }

  async function submit(current) {
    if (!current?.played || current.busy || current.verified || !network.signed) return;
    current.busy = true;
    if (result === current) {
      el('retry-sync').hidden = true;
      el('remote-status').textContent = 'Сверяем оттиск с сервером…';
    }
    setTicket(current.played);
    const ticket = await current.played.ticket;
    try {
      if (!ticket?.runId) throw ticket?.error ?? new Error('No ticket');
      const { trace, palette } = current.item;
      const verified = await network.call('finish', { runId: ticket.runId, trace, palette });
      if (verified.score !== current.item.score) throw new Error('Different print score');
      current.verified = verified;
      current.item.remoteId = verified.runId;
      if (profile.latest === current.item || profile.best[current.item.sheet] === current.item) {
        current.stored = saveProfile(profile);
      }
      if (result !== current) return;
      el('remote-status').textContent = current.stored
        ? 'Оттиск принят в рейтинг.'
        : 'Оттиск принят в рейтинг. Хранилище браузера недоступно.';
      updateComparison();
    } catch {
      if (!ticket?.runId) current.played.ticket = null;
      if (result !== current) return;
      el('remote-status').textContent = current.stored
        ? 'Оттиск есть на устройстве. Сервер пока его не принял.'
        : 'Сервер пока не принял оттиск. Можно скачать PNG.';
      el('retry-sync').hidden = false;
    } finally {
      current.busy = false;
    }
  }

  function stopReplay() {
    if (!replay) return;
    cancelAnimationFrame(replayFrame);
    replay = null;
    el('replay').textContent = 'Повтор хода';
    el('analysis').disabled = false;
    surface.dataset.phase = 'result';
    paint();
  }

  function drawReplay(now) {
    if (!replay || !result) return;
    let remaining = now - replay.start;
    const trace = [];
    for (const [x, y, hold, gap] of result.item.trace) {
      if (remaining < gap) {
        paint({ trace, guides: true, drawCursor: null });
        replayFrame = requestAnimationFrame(drawReplay);
        return;
      }
      remaining -= gap;
      if (remaining < hold) {
        paint({ trace, preview: [x, y, remaining, 0], guides: true, drawCursor: null });
        replayFrame = requestAnimationFrame(drawReplay);
        return;
      }
      remaining -= hold;
      trace.push([x, y, hold, gap]);
    }
    stopReplay();
    announce('Повтор завершён. Итоговый оттиск совпадает с записью.');
  }

  function playReplay() {
    if (!result) return;
    if (!replay) surface.scrollIntoView({ block: 'nearest' });
    if (reduced.matches) {
      if (!replay) {
        replay = { index: 0 };
        el('analysis').disabled = true;
      }
      replay.index++;
      paint({ trace: result.item.trace.slice(0, replay.index), guides: replay.index < PRESS_COUNT, drawCursor: null });
      if (replay.index === PRESS_COUNT) {
        stopReplay();
        announce('Показаны все три оттиска.');
      } else {
        surface.dataset.phase = 'replay';
        el('replay').textContent = 'Следующий прижим';
        announce(`Показан прижим ${replay.index} из ${PRESS_COUNT}.`);
      }
      return;
    }
    if (replay) return stopReplay();
    replay = { start: performance.now() };
    el('replay').textContent = 'Закончить повтор';
    el('analysis').disabled = true;
    surface.dataset.phase = 'replay';
    drawReplay(replay.start);
  }

  function showShare(url, code = null) {
    issuedLink = { url, code };
    el('share-panel').hidden = false;
    el('share-url').value = url;
    el('check-share').hidden = !code;
    el('send-share').hidden = !telegram?.openTelegramLink && !navigator.share;
  }

  async function sharePrint() {
    const current = result;
    if (!current) return;
    el('challenge').disabled = true;
    try {
      await current.verification;
      if (result !== current) return;
      if (network.signed && current.item.remoteId) {
        const shared = await network.call('share', { runId: current.item.remoteId });
        if (result === current) showShare(shared.url, shared.code);
        return;
      }
    } catch {
      if (result !== current) return;
    } finally {
      el('challenge').disabled = false;
    }
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('print', writeInvite(current.item));
    showShare(url.href);
    announce('Готова ссылка на веб-вызов.');
  }

  function showCampaign() {
    lastPrint.hidden = !profile.latest;
    el('campaign-list').replaceChildren(...LEVELS.map((level, index) => {
      const row = document.createElement('li');
      const best = profile.best[level.key];
      const unlocked = levelUnlocked(profile, level.key);
      const play = button(`${index + 1}. ${level.name}`, 'level-card');
      play.dataset.level = level.key;
      play.disabled = !unlocked;
      play.addEventListener('click', () => prepare(level, true));
      const detail = document.createElement('small');
      detail.textContent = best ? `${MEDALS[best.medal].name} · ${best.score}` : unlocked ? 'Доступен' : 'Нужна бронза за предыдущий лист';
      row.append(play, detail);
      if (best) {
        const replayBest = button('Открыть рекорд', 'tool');
        replayBest.setAttribute('aria-label', `Открыть рекорд на листе «${level.name}»`);
        replayBest.addEventListener('click', () => openSaved(best));
        row.append(replayBest);
      }
      return row;
    }));
  }

  function drawDaily() {
    const best = profile.best[today.key];
    el('daily-date').textContent = formatDate.format(new Date(today.date + 'T00:00:00Z')) + ' · UTC';
    el('daily-title').textContent = `Лист дня · ${today.name}`;
    el('daily-description').textContent = today.objective;
    el('daily-best').textContent = best ? `Рекорд ${best.score} из 100. ` : 'Рекорд —';
    if (best) {
      const saved = button('Открыть оттиск', 'tool');
      saved.addEventListener('click', () => openSaved(best));
      el('daily-best').append(saved);
    }
  }

  function showDaily() {
    refreshLocalDay();
    drawDaily();
    if (!network.rankAvailable) return;
    void network.today().then(value => {
      const sheet = resolveSheet(value.sheet);
      if (!sheet?.date) return;
      today = sheet;
      if (panel === 'daily') drawDaily();
    }).catch(() => {});
  }

  function refreshLocalDay() {
    const key = dailyKey();
    if (localDay === key) return;
    localDay = key;
    today = resolveSheet(key);
  }

  function showCollection() {
    el('collection-status').textContent = `Очки за медали ${medalPoints(profile)} из ${LEVELS.length * MEDALS.gold.points}`;
    el('palette-list').replaceChildren(...Object.entries(PALETTES).map(([key, palette]) => {
      const row = document.createElement('li');
      const select = button(palette.name, 'level-card palette-card');
      select.style.setProperty('--swatch', palette.color);
      select.dataset.palette = key;
      select.disabled = !canUsePalette(profile, key);
      select.setAttribute('aria-pressed', String(profile.settings.palette === key));
      select.addEventListener('click', () => {
        profile.settings.palette = key;
        if (!run.trace.length && !result) {
          run.palette = key;
          paint();
        }
        saveProfile(profile, 'palette');
        for (const item of el('palette-list').querySelectorAll('[data-palette]')) {
          item.setAttribute('aria-pressed', String(item === select));
        }
        announce(`Выбрана краска «${palette.name}».`);
      });
      const requirement = document.createElement('small');
      requirement.textContent = palette.medals ? `От ${palette.medals} очков за медали` : 'Доступна сразу';
      row.append(select, requirement);
      return row;
    }));
  }

  async function showRank(key = el('rank-sheet').value || run.sheet.key) {
    const choices = new Map([[today.key, 'Сегодня · ' + today.name], ...LEVELS.map(level => [level.key, level.name])]);
    const selected = resolveSheet(key);
    if (selected && !choices.has(key)) choices.set(key, selected.name + ' · ' + selected.date);
    const selector = el('rank-sheet');
    if ([...selector.options].map(option => option.value).join('|') !== [...choices.keys()].join('|')) {
      selector.replaceChildren(...[...choices].map(([value, name]) => new Option(name, value)));
    }
    selector.value = selected ? key : today.key;
    key = selector.value;
    const request = ++rankSequence;
    const output = el('rank-rows');
    const notice = el('rank-status');
    output.replaceChildren();
    const best = profile.best[key];
    const local = best ? ` Рекорд на устройстве ${best.score}.` : '';
    if (!network.rankAvailable) {
      notice.textContent = 'Общий рейтинг доступен в версии с сервером.' + local;
      return;
    }
    notice.textContent = 'Загружаем рейтинг…';
    try {
      const { entries, personalBest } = await network.rank(key);
      if (request !== rankSequence) return;
      notice.textContent = entries.length ? 'Лучший проверенный оттиск каждого игрока.' : 'На этом листе пока нет проверенных оттисков.';
      notice.textContent += personalBest == null ? local : ` Твой подтверждённый рекорд ${personalBest}.`;
      output.replaceChildren(...entries.map(entry => {
        const row = document.createElement('li');
        row.value = entry.rank;
        const name = document.createElement('span');
        name.className = 'rank-name';
        name.textContent = entry.own ? entry.label + ' · ты' : entry.label;
        const score = document.createElement('strong');
        score.className = 'rank-score';
        score.textContent = entry.score;
        row.append(name, score);
        return row;
      }));
    } catch {
      if (request === rankSequence) notice.textContent = 'Сервер рейтинга пока недоступен.' + local;
    }
  }

  function syncSetting(name) {
    el(name).setAttribute('aria-pressed', String(profile.settings[name]));
  }

  function position(event) {
    const box = surface.getBoundingClientRect();
    const limit = value => Math.round(Math.max(0, Math.min(BOARD, value)));
    return { x: limit((event.clientX - box.left) * BOARD / box.width), y: limit((event.clientY - box.top) * BOARD / box.height) };
  }

  surface.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || !beginPress(position(event), event.pointerId)) return;
    cursor = null;
    event.preventDefault();
    try { surface.setPointerCapture(event.pointerId); } catch { /* The pointer can end before capture. */ }
  });
  surface.addEventListener('pointerup', event => endPress(event.pointerId));
  for (const type of ['pointercancel', 'lostpointercapture']) {
    surface.addEventListener(type, event => {
      if (pressed?.trigger === event.pointerId) cancelPress();
    });
  }

  surface.addEventListener('keydown', event => {
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = directions[event.key];
    if (result || !direction && event.code !== 'Space' && event.code !== 'Enter') return;
    event.preventDefault();
    cursor ??= { x: BOARD / 2, y: BOARD / 2 };
    if (direction && !pressed) {
      const distance = event.shiftKey ? 50 : 20;
      const limit = value => Math.max(0, Math.min(BOARD, value));
      cursor = { x: limit(cursor.x + direction[0] * distance), y: limit(cursor.y + direction[1] * distance) };
      status(`Точка ${cursor.x / 10}% слева, ${cursor.y / 10}% сверху.`);
      paint();
    } else if (!direction && !event.repeat) beginPress(cursor, event.code);
  });
  window.addEventListener('keyup', event => endPress(event.code));
  surface.addEventListener('blur', () => {
    if (typeof pressed?.trigger === 'string') cancelPress();
  });
  window.addEventListener('blur', cancelPress);
  window.addEventListener('pagehide', cancelPress);
  reduced.addEventListener('change', stopReplay);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelPress();
      stopReplay();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      cancelPress();
      stopReplay();
    }
  });

  el('manual-stamp').addEventListener('click', () => {
    if (pressed || result || openingInvite) return;
    setTicket(run);
    feedback.prime(profile.settings.sound);
    const now = performance.now();
    deposit(Number(el('position-x').value), Number(el('position-y').value), Number(el('pressure').value), now, now);
  });
  sections.forEach(control => control.addEventListener('click', () => setPanel(control.dataset.panel)));
  for (const name of ['sound', 'haptics']) {
    syncSetting(name);
    el(name).addEventListener('click', () => {
      profile.settings[name] = !profile.settings[name];
      if (name === 'sound') feedback.prime(profile.settings.sound);
      syncSetting(name);
      saveProfile(profile, name);
    });
  }
  el('retry').addEventListener('click', () => prepare(run.sheet, true));
  el('next-level').addEventListener('click', () => {
    const next = nextLevel();
    if (next) prepare(next, true);
  });
  el('analysis').addEventListener('click', () => {
    analysis = !analysis;
    el('analysis').setAttribute('aria-pressed', String(analysis));
    paint();
    if (analysis) {
      surface.scrollIntoView({ block: 'nearest' });
      announce('На листе отмечены пропуски и краска за контуром.');
    }
  });
  el('replay').addEventListener('click', playReplay);
  el('challenge').addEventListener('click', () => void sharePrint());
  el('save-png').addEventListener('click', event => {
    if (!result || telegram?.platform !== 'android' || !telegram.openLink) return;
    const url = new URL(location.pathname, location.origin);
    url.hash = new URLSearchParams({ png: writeInvite(result.item) });
    telegram.openLink(url.href, { try_browser: 'chrome' });
    event.preventDefault();
  });
  el('retry-sync').addEventListener('click', () => {
    if (result) result.verification = submit(result);
  });
  el('copy-share').addEventListener('click', async () => {
    const field = el('share-url');
    try {
      await navigator.clipboard.writeText(field.value);
      announce('Ссылка скопирована.');
    } catch {
      field.focus();
      field.select();
      announce('Скопируй выделенную ссылку.');
    }
  });
  el('send-share').addEventListener('click', () => {
    if (!issuedLink) return;
    if (telegram?.openTelegramLink) {
      const url = new URL('https://t.me/share/url');
      url.searchParams.set('url', issuedLink.url);
      telegram.openTelegramLink(url.href);
    } else void navigator.share?.({ title: 'Оттиск', url: issuedLink.url }).catch(() => {});
  });
  el('check-share').addEventListener('click', async () => {
    const link = issuedLink;
    if (!link?.code) return;
    try {
      const response = await network.call('lookup', { code: link.code });
      if (issuedLink !== link) return;
      const box = el('comparison');
      box.hidden = false;
      box.textContent = response.friendScore == null ? 'Друг ещё не закончил этот лист.'
        : `У тебя ${response.ownerScore}, лучший ответ друга ${response.friendScore}.`;
    } catch {
      announce('Ответ пока не удалось загрузить.');
    }
  });
  lastPrint.addEventListener('click', () => openSaved(profile.latest));
  el('daily-start').addEventListener('click', () => {
    refreshLocalDay();
    prepare(today, true);
  });
  el('daily-rank').addEventListener('click', () => {
    refreshLocalDay();
    const key = today.key;
    setPanel('rank');
    void showRank(key);
  });
  el('rank-sheet').addEventListener('change', event => void showRank(event.target.value));
  window.addEventListener('storage', event => {
    if (!syncProfile(profile, event)) return;
    for (const setting of ['sound', 'haptics']) syncSetting(setting);
    if (!result && !run.trace.length && !pressed && run.palette !== profile.settings.palette) {
      run.palette = profile.settings.palette;
      paint();
    }
    if (panel === 'campaign') showCampaign();
    else if (panel === 'daily') drawDaily();
    else if (panel === 'collection') showCollection();
    else if (panel === 'play') {
      setHeading();
      if (result) el('next-level').hidden = !nextLevel();
    }
  });

  const webItem = readInvite(query.get('print'));
  const downloadItem = readInvite(launch.get('png'));
  if (webItem) invite = { item: webItem, verified: false };
  if (downloadItem) openSaved(downloadItem);
  else prepare(resolveSheet(webItem?.sheet) ?? firstUnfinished(profile));

  async function connect() {
    telegram = await connectTelegram({
      color: getComputedStyle(document.documentElement).getPropertyValue('--desk').trim(),
      lockVerticalSwipes: false,
      onLateReady: () => void connect()
    }).catch(() => null);
    const code = telegram?.initDataUnsafe?.start_param ?? initialStart;
    if (hasInvite(code)) {
      openClassic();
      return;
    }
    telegram?.onEvent?.('deactivated', () => {
      cancelPress();
      stopReplay();
    });
    network = createPrintNetwork(telegram, transport);
    if (network.signed && isPrintInvite(code)) {
      openingInvite = true;
      cancelPress();
      status('Открываем лист вызова…');
      try {
        const found = await network.call('lookup');
        const item = impression(resolveSheet(found.sheet), found.ownerTrace, found.ownerPalette, 0);
        if (item && item.score === found.ownerScore) {
          invite = found.own ? null : { item, verified: true };
          openingInvite = false;
          prepare(resolveSheet(found.sheet));
        } else announce('Запись вызова недоступна.');
      } catch {
        announce('Вызов недоступен. Можно напечатать текущий лист.');
      }
    } else if (openingInvite) announce('Вызов открывается в подключённом мини-приложении Telegram.');
    openingInvite = false;
    if (!result && !run.trace.length && !pressed) status('');
    if (result?.played && !result.verified && network.signed) result.verification = submit(result);
    else if (!result && (pressed || run.trace.length)) setTicket(run);
    if (panel === 'rank') void showRank();
  }
  void connect();
}
