export const RULESET = 1;
export const BOARD = 1000;
export const PRESS_COUNT = 3;
export const DAILY_PREFIX = 'd-';
export const MAX_PRESS_MS = 1400;
export const MAX_TRACE_MS = 30 * 60_000;
export const DEFAULT_PALETTE = 'soot';

export const PALETTES = Object.freeze({
  soot: { name: 'Сажа', color: '#282723', medals: 0 },
  vermilion: { name: 'Киноварь', color: '#b63e27', medals: 3 },
  ultramarine: { name: 'Ультрамарин', color: '#264c99', medals: 7 },
  ochre: { name: 'Охра', color: '#a16b20', medals: 12 }
});

export const MEDALS = Object.freeze({
  none: { name: 'Без медали', points: 0, minimum: 0 },
  bronze: { name: 'Бронза', points: 1, minimum: 55 },
  silver: { name: 'Серебро', points: 2, minimum: 74 },
  gold: { name: 'Золото', points: 3, minimum: 88 }
});

const ellipse = (x, y, rx, ry = rx, angle = 0) => ({ kind: 'ellipse', x, y, rx, ry, angle });
const rectangle = (x, y, rx, ry, corner, angle = 0) => ({ kind: 'rect', x, y, rx, ry, corner, angle });
const halfTurn = Math.PI / 2;

export const LEVELS = Object.freeze([
  {
    key: 'l1', name: 'Три круга', objective: 'Закрой три круга. У каждого свой размер.',
    shapes: [ellipse(285, 340, 126), ellipse(695, 350, 148), ellipse(494, 690, 143)]
  },
  {
    key: 'l2', name: 'Ступени', objective: 'Заполни три ступени по диагонали. Проверь углы и поля.',
    shapes: [rectangle(280, 720, 107, 101, 43), rectangle(500, 500, 119, 112, 47), rectangle(720, 280, 135, 125, 64)]
  },
  {
    key: 'l3', name: 'Связка', objective: 'Соедини три овала. В местах встречи краска может наложиться.',
    shapes: [ellipse(320, 536, 153, 125, -.35), ellipse(516, 469, 151, 127, -.4), ellipse(696, 386, 162, 135, -.47)]
  },
  {
    key: 'l4', name: 'Ромбы', objective: 'Заполни три ромба с закруглёнными углами.',
    shapes: [rectangle(495, 273, 105, 105, 37, Math.PI / 4), rectangle(255, 642, 111, 111, 36, Math.PI / 4), rectangle(743, 632, 123, 123, 46, Math.PI / 4)]
  },
  {
    key: 'l5', name: 'Дуга', objective: 'Собери дугу из трёх форм. Сохрани светлую выемку внутри.',
    shapes: [ellipse(303, 590, 167, 127, -.97), ellipse(493, 371, 161, 133, -.09), ellipse(699, 530, 166, 121, .97)]
  },
  {
    key: 'l6', name: 'У самого края', objective: 'Напечатай крупную форму и две малые. У края листа остаётся мало места.',
    shapes: [ellipse(240, 273, 150, 133, -.3), rectangle(735, 304, 125, 124, 54, .33), ellipse(622, 715, 210, 180, -.17)]
  }
]);

const dayPattern = /^d-(\d{4}-\d{2}-\d{2})$/;
const dayLength = 86_400_000;
const campaign = new Map(LEVELS.map(level => [level.key, level]));

export const dailyKey = (timestamp = Date.now()) => DAILY_PREFIX + new Date(timestamp).toISOString().slice(0, 10);
export const paletteAllowed = key => typeof key === 'string' && Object.hasOwn(PALETTES, key);

function turnShape(shape, turns, mirror) {
  let { x, y, angle } = shape;
  for (let turn = 0; turn < turns; turn++) {
    [x, y] = [BOARD - y, x];
    angle += halfTurn;
  }
  if (mirror) {
    x = BOARD - x;
    angle = Math.PI - angle;
  }
  return { ...shape, x, y, angle };
}

export function resolveSheet(key) {
  if (campaign.has(key)) return campaign.get(key);
  const date = typeof key === 'string' && dayPattern.exec(key)?.[1];
  if (!date) return null;
  const time = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(time) || dailyKey(time) !== key) return null;
  const day = time / dayLength;
  const source = LEVELS[((day % LEVELS.length) + LEVELS.length) % LEVELS.length];
  const variation = Math.imul(day, 0x9e3779b1) >>> 0;
  return {
    ...source,
    key, date, template: source.key,
    shapes: source.shapes.map(shape => turnShape(shape, variation & 3, Boolean(variation & 8)))
  };
}

export function traceTime(trace) {
  return trace.reduce((total, [, , held, gap]) => total + held + gap, 0);
}

export function validateTrace(input, { partial = false } = {}) {
  if (!Array.isArray(input) || input.length > PRESS_COUNT || (!partial && input.length !== PRESS_COUNT)) return null;
  const trace = [];
  for (const [index, stamp] of input.entries()) {
    if (!Array.isArray(stamp) || stamp.length !== 4) return null;
    const [x, y, held, gap] = stamp;
    if (![x, y, held, gap].every(Number.isInteger) || x < 0 || x > BOARD || y < 0 || y > BOARD ||
        held < 0 || held > MAX_TRACE_MS || gap < 0 || gap > MAX_TRACE_MS || (index === 0 && gap !== 0)) return null;
    trace.push([x, y, held, gap]);
  }
  return traceTime(trace) <= MAX_TRACE_MS ? trace : null;
}

export function radiusFor(milliseconds) {
  const fraction = Math.max(0, Math.min(milliseconds / MAX_PRESS_MS, 1));
  return 47 + 195 * (1 - (1 - fraction) ** 1.8);
}

const rimVariation = .05;

export function stampRadiusAt(stamp, index, angle) {
  const [x, y, held] = stamp;
  const phase = x * .027 + y * .034 + index * 1.41;
  const grain = .026 * Math.sin(3 * angle + phase) +
    .014 * Math.sin(7 * angle - phase * 1.7) + .010 * Math.sin(13 * angle + phase * .8);
  return radiusFor(held) * (1 + grain);
}

export function shapeContains(shape, x, y) {
  const dx = x - shape.x, dy = y - shape.y;
  const cos = Math.cos(shape.angle), sin = Math.sin(shape.angle);
  const localX = dx * cos + dy * sin;
  const localY = dy * cos - dx * sin;
  if (shape.kind === 'ellipse') return (localX / shape.rx) ** 2 + (localY / shape.ry) ** 2 <= 1;
  const sideX = Math.abs(localX), sideY = Math.abs(localY);
  if (sideX > shape.rx || sideY > shape.ry) return false;
  const cornerX = Math.max(0, sideX - shape.rx + shape.corner);
  const cornerY = Math.max(0, sideY - shape.ry + shape.corner);
  return cornerX ** 2 + cornerY ** 2 <= shape.corner ** 2;
}

export function targetContains(sheet, x, y) {
  return x >= 0 && y >= 0 && x <= BOARD && y <= BOARD &&
    sheet.shapes.some(shape => shapeContains(shape, x, y));
}

const step = 10;
const columns = BOARD / step;
const masks = new WeakMap();

function targetMask(sheet) {
  const existing = masks.get(sheet);
  if (existing) return existing;
  const cells = new Uint8Array(columns * columns);
  let area = 0;
  for (let row = 0; row < columns; row++) {
    for (let column = 0; column < columns; column++) {
      if (!targetContains(sheet, (column + .5) * step, (row + .5) * step)) continue;
      cells[row * columns + column] = 1;
      area++;
    }
  }
  const result = { cells, area };
  masks.set(sheet, result);
  return result;
}

function marksInk(stamp, x, y) {
  const dx = x - stamp.value[0], dy = y - stamp.value[1];
  const distanceSquared = dx * dx + dy * dy;
  if (distanceSquared > stamp.outside ** 2) return false;
  if (distanceSquared <= stamp.inside ** 2) return true;
  return distanceSquared <= stampRadiusAt(stamp.value, stamp.index, Math.atan2(dy, dx)) ** 2;
}

function medalFor(score) {
  if (score >= MEDALS.gold.minimum) return 'gold';
  if (score >= MEDALS.silver.minimum) return 'silver';
  if (score >= MEDALS.bronze.minimum) return 'bronze';
  return 'none';
}

export function scorePrint(sheet, trace) {
  const valid = validateTrace(trace, { partial: true });
  if (!sheet || !valid?.length) return { score: 0, coverage: 0, clean: 0, medal: 'none' };
  const target = targetMask(sheet);
  const stamps = valid.map((value, index) => {
    const radius = radiusFor(value[2]);
    return { value, index, inside: radius * (1 - rimVariation), outside: radius * (1 + rimVariation) };
  });
  const firstColumn = Math.floor(Math.min(...stamps.map(stamp => stamp.value[0] - stamp.outside)) / step);
  const lastColumn = Math.floor(Math.max(...stamps.map(stamp => stamp.value[0] + stamp.outside)) / step);
  const firstRow = Math.floor(Math.min(...stamps.map(stamp => stamp.value[1] - stamp.outside)) / step);
  const lastRow = Math.floor(Math.max(...stamps.map(stamp => stamp.value[1] + stamp.outside)) / step);
  let ink = 0, hit = 0;
  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      const x = (column + .5) * step, y = (row + .5) * step;
      if (!stamps.some(stamp => marksInk(stamp, x, y))) continue;
      ink++;
      if (row >= 0 && row < columns && column >= 0 && column < columns) hit += target.cells[row * columns + column];
    }
  }
  const coverage = hit / target.area;
  const clean = ink ? hit / ink : 0;
  const score = Math.round(100 * coverage ** .75 * clean ** .40);
  return { score, coverage: Math.round(coverage * 100), clean: Math.round(clean * 100), medal: medalFor(score) };
}
