import { connectTelegram, hasInvite } from '../game/telegram.js';
import { transport } from '../game/runtime.js';
import { BOARD, LEVELS, MAX_PRESS_MS, MAX_TRACE_MS, MEDALS, PALETTES, PRESS_COUNT, dailyKey, resolveSheet, traceTime } from './rules.js';
import { createSheetRenderer } from './render.js';
import { createPrintFeedback } from './feedback.js';
import { printMotion } from './motion.js';
import { canUsePalette, firstUnfinished, impression, levelUnlocked, loadProfile, medalPoints, readInvite, recordImpression, saveProfile, syncProfile, writeInvite } from './profile.js';
import { createPrintNetwork, isPrintInvite } from './network.js';

const query = new URLSearchParams(location.search);
const launch = new URLSearchParams(location.hash.slice(1));
const initialStart = query.get('tgWebAppStartParam') ?? launch.get('tgWebAppStartParam') ??
  new URLSearchParams(launch.get('tgWebAppData') ?? '').get('start_param') ?? window.Telegram?.WebApp?.initDataUnsafe?.start_param;
const MAX_REPLAY_GAP_MS = 240;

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
  const motion = printMotion(reduced, el('press-roller'), el('print-lift'));
  const profile = loadProfile();
  const sections = [...document.querySelectorAll('[data-panel]')];
  const compact = matchMedia('(max-width: 799px)');
  const toolbar = el('print-toolbar');
  const sectionList = el('print-sections');
  const modesToggle = el('modes-toggle');
  const backToPrint = el('back-to-print');
  const pairSheets = el('pair-sheets');
  const pairAlign = el('pair-align');
  const pairOffset = el('pair-offset');
  const replayControl = el('replay');
  const replayControls = el('replay-controls');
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
  let shareRequest = null;
  let modesOpen = false;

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
    motion.message(el('input-status'), message);
  }

  function updateMeter(count, pulse = false) {
    el('press-count').textContent = `${count} из ${PRESS_COUNT} прижимов`;
    el('press-progress').value = count;
    surface.dataset.count = count;
    if (pulse) motion.enter(el('press-progress'), 140);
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
    const changed = panel !== name;
    if (changed) {
      motion.clearPaper();
      rankSequence++;
    }
    panel = name;
    backToPrint.hidden = name === 'play';
    for (const control of sections) {
      const selected = control.dataset.panel === name;
      if (selected) control.setAttribute('aria-current', 'page');
      else control.removeAttribute('aria-current');
      if (changed) motion.showPanel(el(control.getAttribute('aria-controls')), selected);
    }
    if (name === 'campaign') showCampaign();
    if (name === 'daily') showDaily();
    if (name === 'rank') void showRank();
    if (name === 'collection') showCollection();
  }

  function setModes(open) {
    modesOpen = open;
    modesToggle.setAttribute('aria-expanded', String(open));
    motion.show(sectionList, !compact.matches || open, compact.matches);
  }

  function placeToolbar() {
    const main = el('print-main');
    const oldFocus = document.activeElement;
    if (compact.matches && main.nextElementSibling !== toolbar) main.after(toolbar);
    if (!compact.matches && toolbar.nextElementSibling !== main) main.before(toolbar);
    setModes(false);
    if (compact.matches && sectionList.contains(oldFocus)) focusNear(modesToggle);
    else if (!compact.matches && oldFocus === modesToggle) focusNear(sections.find(control => control.dataset.panel === panel));
    else if (toolbar.contains(oldFocus) && oldFocus !== document.activeElement) oldFocus.focus({ preventScroll: true });
  }

  function setTicket(target) {
    if (!network.signed || target.ticket) return;
    target.ticket = network.call('open', { sheet: target.sheet.key }).catch(error => ({ error }));
  }

  function prepare(sheet, focus = false) {
    cancelPress();
    stopReplay();
    if (replayControl.parentElement === replayControls) {
      el('analysis').after(replayControl);
      replayControls.hidden = true;
    }
    motion.clearPaper();
    run = { sheet, trace: [], palette: profile.settings.palette, lastRelease: null, ticket: null };
    result = null;
    cursor = null;
    analysis = false;
    surface.dataset.phase = 'ready';
    surface.setAttribute('aria-describedby', 'print-instruction input-status');
    motion.retire([el('result')]);
    el('print-instruction').inert = false;
    for (const id of ['run-meta', 'manual']) motion.show(el(id), true);
    closeShare();
    el('analysis').setAttribute('aria-pressed', 'false');
    updateMeter(0);
    setHeading();
    paint();
    status(openingInvite ? 'Открываем лист вызова…' : '');
    setPanel('play');
    if (focus) focusNear(surface);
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
      const duration = Math.round(now - pressed.start);
      paint({ preview: [pressed.x, pressed.y, duration, 0] });
      motion.roll(pressed.x, pressed.y, duration, run.palette);
    }
    pressFrame = requestAnimationFrame(animatePress);
  }

  function cancelPress() {
    if (!pressed) return;
    const trigger = pressed.trigger;
    cancelAnimationFrame(pressFrame);
    pressed = null;
    motion.liftRoller();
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
    motion.liftRoller();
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
    const complete = run.trace.length === PRESS_COUNT;
    updateMeter(run.trace.length, !complete);
    feedback.stamp({ ...profile.settings, telegram, complete });
    if (complete) {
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
    closeShare();
    el('retry-sync').hidden = true;
    motion.message(el('remote-status'), stored ? '' : 'Хранилище браузера недоступно. Можно скачать PNG.');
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
    el('print-instruction').inert = true;
    motion.retire(['run-meta', 'manual'].map(el));
    motion.show(el('result'), true);
    if (played) motion.uncover();
    focusNear(el('result-title'));
  }

  function focusNear(node) {
    const bounds = node.getBoundingClientRect();
    node.focus({ preventScroll: true });
    if (bounds.bottom <= 0 || bounds.top >= innerHeight) {
      node.scrollIntoView({ block: 'nearest', behavior: reduced.matches || node === surface ? 'instant' : 'smooth' });
    }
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
    const pair = el('print-pair');
    const match = inviteOnSheet(run.sheet);
    const past = result?.verified?.comparison;
    if (!result || !match && !past) {
      motion.show(box, false);
      motion.show(pair, false);
      box.textContent = '';
      return;
    }
    motion.show(box, true);
    const label = past ? 'Вызов подтверждён' : match.verified ? 'Вызов друга' : 'Веб-вызов';
    const score = past?.ownerScore ?? match.item.score;
    motion.message(box, `${label} · У друга ${score}, у тебя ${result.item.score}`);
    if (!match || result.comparedWith === match.item) return;
    el('pair-friend-print').src = renderer.proof({
      sheet: run.sheet, trace: match.item.trace, palette: match.item.palette
    });
    el('pair-own-print').src = el('save-png').href;
    el('pair-friend-score').textContent = score;
    el('pair-own-score').textContent = result.item.score;
    result.comparedWith = match.item;
    pairOffset.value = '50';
    moveDivider();
    alignPair(false);
    motion.show(pair, true);
  }

  function alignPair(aligned) {
    pairAlign.setAttribute('aria-pressed', String(aligned));
    pairSheets.toggleAttribute('data-aligned', aligned);
    el('pair-divider').hidden = !aligned;
  }

  function moveDivider() {
    pairSheets.style.setProperty('--proof-edge', `${pairOffset.value}%`);
  }

  async function submit(current) {
    if (!current?.played || current.busy || current.verified || !network.signed) return;
    current.busy = true;
    if (result === current) {
      motion.show(el('retry-sync'), false, true);
      motion.message(el('remote-status'), 'Сверяем оттиск с сервером…');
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
      motion.message(el('remote-status'), current.stored
        ? 'Оттиск принят в рейтинг.'
        : 'Оттиск принят в рейтинг. Хранилище браузера недоступно.');
      updateComparison();
    } catch {
      if (!ticket?.runId) current.played.ticket = null;
      if (result !== current) return;
      motion.message(el('remote-status'), current.stored
        ? 'Оттиск есть на устройстве. Сервер пока его не принял.'
        : 'Сервер пока не принял оттиск. Можно скачать PNG.');
      motion.show(el('retry-sync'), true);
    } finally {
      current.busy = false;
    }
  }

  function stopReplay() {
    if (!replay) return;
    cancelAnimationFrame(replayFrame);
    replay = null;
    motion.liftRoller();
    replayControl.textContent = 'Повтор хода';
    el('analysis').disabled = false;
    surface.dataset.phase = 'result';
    paint();
  }

  function drawReplay(now) {
    if (!replay || !result) return;
    let remaining = now - replay.start;
    const trace = [];
    for (const stamp of result.item.trace) {
      const [x, y, recordedHold, recordedGap] = stamp;
      const pause = Math.min(recordedGap, MAX_REPLAY_GAP_MS);
      const hold = Math.min(recordedHold, MAX_PRESS_MS);
      if (remaining < pause) {
        motion.liftRoller();
        paint({ trace, guides: true, drawCursor: null });
        replayFrame = requestAnimationFrame(drawReplay);
        return;
      }
      remaining -= pause;
      if (remaining < hold) {
        paint({ trace, preview: [x, y, remaining, 0], guides: true, drawCursor: null });
        motion.roll(x, y, remaining, result.item.palette);
        replayFrame = requestAnimationFrame(drawReplay);
        return;
      }
      remaining -= hold;
      trace.push(stamp);
    }
    stopReplay();
    announce('Повтор завершён. Итоговый оттиск совпадает с записью.');
  }

  function playReplay() {
    if (!result) return;
    if (!replay) {
      replayControls.hidden = false;
      replayControls.append(replayControl);
      surface.scrollIntoView({ block: 'start', behavior: 'instant' });
      replayControl.focus({ preventScroll: true });
    }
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
        replayControl.textContent = 'Следующий прижим';
        announce(`Показан прижим ${replay.index} из ${PRESS_COUNT}.`);
      }
      return;
    }
    if (replay) return stopReplay();
    replay = { start: performance.now() };
    replayControl.textContent = 'Закончить повтор';
    el('analysis').disabled = true;
    surface.dataset.phase = 'replay';
    drawReplay(replay.start);
  }

  function closeShare(outgoing = false) {
    shareRequest = null;
    issuedLink = null;
    el('challenge').setAttribute('aria-expanded', 'false');
    el('challenge').removeAttribute('aria-busy');
    motion.show(el('share-panel'), false, outgoing);
  }

  function showShare(url, code = null) {
    const text = `Попробуй тот же лист «${run.sheet.name}». Сравним оттиски.`;
    issuedLink = { url, code, text };
    el('share-url').value = url;
    motion.message(el('share-status'), '');
    motion.message(el('share-answer'), '');
    el('check-share').hidden = !code;
    el('check-share').removeAttribute('aria-busy');
    el('send-share').hidden = !telegram?.openTelegramLink && !navigator.share;
    el('share-options').hidden = false;
    announce(code ? 'Ссылка на вызов готова.' : 'Готова ссылка на веб-вызов.');
  }

  async function sharePrint() {
    const current = result;
    if (!current || shareRequest) return;
    const challenge = el('challenge');
    if (issuedLink) return closeShare(true);
    challenge.setAttribute('aria-expanded', 'true');
    if (current.signedLink) {
      showShare(current.signedLink.url, current.signedLink.code);
      motion.show(el('share-panel'), true);
      return;
    }
    const request = Symbol();
    shareRequest = request;
    challenge.setAttribute('aria-busy', 'true');
    el('share-options').hidden = true;
    motion.message(el('share-answer'), '');
    motion.message(el('share-status'), 'Готовим ссылку…');
    motion.show(el('share-panel'), true);
    announce('Готовим ссылку…');
    try {
      await current.verification;
      if (shareRequest !== request) return;
      if (network.signed && current.item.remoteId) {
        const shared = await network.call('share', { runId: current.item.remoteId });
        if (shareRequest === request) {
          current.signedLink = shared;
          showShare(shared.url, shared.code);
        }
        return;
      }
    } catch {
      if (shareRequest !== request) return;
    } finally {
      if (shareRequest === request) {
        shareRequest = null;
        challenge.removeAttribute('aria-busy');
      }
    }
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('print', writeInvite(current.item));
    showShare(url.href);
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
      motion.message(notice, 'Общий рейтинг доступен в версии с сервером.' + local);
      return;
    }
    motion.message(notice, 'Загружаем рейтинг…');
    try {
      const { entries, personalBest } = await network.rank(key);
      if (request !== rankSequence) return;
      const description = entries.length ? 'Лучший проверенный оттиск каждого игрока.' : 'На этом листе пока нет проверенных оттисков.';
      motion.message(notice, description + (personalBest == null ? local : ` Твой подтверждённый рекорд ${personalBest}.`));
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
      if (entries.length) motion.enter(output);
    } catch {
      if (request === rankSequence) motion.message(notice, 'Сервер рейтинга пока недоступен.' + local);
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
  window.addEventListener('pagehide', settle);
  window.addEventListener('resize', motion.finish);
  reduced.addEventListener('change', () => {
    stopReplay();
    motion.finish();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) settle();
  });
  function settle() {
    cancelPress();
    stopReplay();
    motion.finish();
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      cancelPress();
      stopReplay();
      if (modesOpen) {
        focusNear(modesToggle);
        setModes(false);
        return;
      }
      if (shareRequest || issuedLink) {
        focusNear(el('challenge'));
        closeShare(true);
      }
    }
  });

  const manual = el('manual');
  motion.disclosure(manual, manual.querySelector('summary'), manual.querySelector('.manual-controls'));
  el('manual-stamp').addEventListener('click', () => {
    if (pressed || result || openingInvite) return;
    setTicket(run);
    feedback.prime(profile.settings.sound);
    const now = performance.now();
    deposit(Number(el('position-x').value), Number(el('position-y').value), Number(el('pressure').value), now, now);
  });
  sections.forEach(control => control.addEventListener('click', () => {
    const name = control.dataset.panel;
    setPanel(name);
    if (!compact.matches) return;
    setModes(false);
    focusNear(name === 'play' ? surface : el(control.getAttribute('aria-controls')).querySelector('h2'));
  }));
  modesToggle.addEventListener('click', event => {
    setModes(!modesOpen);
    if (modesOpen && event.detail === 0) focusNear(sections.find(control => control.dataset.panel !== 'play'));
  });
  backToPrint.addEventListener('click', () => {
    setModes(false);
    setPanel('play');
    focusNear(surface);
  });
  compact.addEventListener('change', placeToolbar);
  placeToolbar();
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
  replayControl.addEventListener('click', playReplay);
  pairAlign.addEventListener('click', () => alignPair(pairAlign.getAttribute('aria-pressed') !== 'true'));
  pairOffset.addEventListener('input', moveDivider);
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
    const link = issuedLink;
    if (!link) return;
    const field = el('share-url');
    try {
      await navigator.clipboard.writeText(field.value);
      if (issuedLink === link) motion.message(el('share-status'), 'Ссылка скопирована.');
    } catch {
      selectShare(link);
    }
  });
  function selectShare(link) {
    if (issuedLink !== link) return;
    const field = el('share-url');
    focusNear(field);
    field.select();
    motion.message(el('share-status'), 'Скопируй выделенную ссылку.');
  }
  el('send-share').addEventListener('click', async () => {
    const link = issuedLink;
    if (!link) return;
    try {
      if (telegram?.openTelegramLink) {
        const url = new URL('https://t.me/share/url');
        url.searchParams.set('url', link.url);
        url.searchParams.set('text', link.text);
        telegram.openTelegramLink(url.href);
      } else if (navigator.share) await navigator.share({ title: 'Оттиск', text: link.text, url: link.url });
      else selectShare(link);
    } catch (error) {
      if (error?.name !== 'AbortError') selectShare(link);
    }
  });
  el('check-share').addEventListener('click', async () => {
    const link = issuedLink;
    if (!link?.code || link.checking) return;
    const control = el('check-share');
    link.checking = true;
    control.setAttribute('aria-busy', 'true');
    motion.message(el('share-status'), 'Проверяем ответ…');
    try {
      const response = await network.call('lookup', { code: link.code });
      if (issuedLink !== link) return;
      motion.message(el('share-status'), '');
      motion.message(el('share-answer'), response.friendScore == null ? 'Друг ещё не закончил этот лист.'
        : `У тебя ${response.ownerScore}, лучший ответ друга ${response.friendScore}.`);
    } catch {
      if (issuedLink === link) motion.message(el('share-status'), 'Ответ пока не удалось загрузить.');
    } finally {
      if (issuedLink === link) {
        link.checking = false;
        control.removeAttribute('aria-busy');
      }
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
    telegram?.onEvent?.('deactivated', settle);
    network = createPrintNetwork(telegram, transport);
    let inviteNotice = '';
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
        } else inviteNotice = 'Запись вызова недоступна. Можно напечатать текущий лист.';
      } catch {
        inviteNotice = 'Вызов недоступен. Можно напечатать текущий лист.';
      }
    } else if (openingInvite) inviteNotice = 'Вызов открывается в подключённом мини-приложении Telegram.';
    openingInvite = false;
    if (!result && !run.trace.length && !pressed) status(inviteNotice);
    if (result?.played && !result.verified && network.signed) result.verification = submit(result);
    else if (!result && (pressed || run.trace.length)) setTicket(run);
    if (panel === 'rank') void showRank();
  }
  void connect();
}
