export const ROWS = 120;
export const PERIOD = 100;
export const DURATION = ROWS * PERIOD;
export const RULESET = 1;
export const EMPTY = -1;
const TAU = Math.PI * 2;

export const POSTERS = [
  { name: 'Орбита', roman: 'I', ink: '#2448DB', accent: '#D64629', paper: '#F6E9CE', dark: '#141845', label: 'КОСМОС В ДВИЖЕНИИ' },
  { name: 'Сигнал', roman: 'II', ink: '#A43823', accent: '#203C85', paper: '#F7E5CB', dark: '#31191A', label: 'ЧАСТОТА ОТКЛИКА' },
  { name: 'Прилив', roman: 'III', ink: '#0A5B46', accent: '#D14327', paper: '#F3E2C2', dark: '#143129', label: 'ГРАВИТАЦИЯ ВОДЫ' }
];

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const normalizeSeed = (value) => typeof value === 'string' && /^[a-f0-9]{8}$/i.test(value) ? value.toLowerCase() : null;

export function randomSeed() {
  const [number] = globalThis.crypto.getRandomValues(new Uint32Array(1));
  return number.toString(16).padStart(8, '0');
}

export function noise(seed, n) {
  let value = (seed ^ Math.imul(n + 23, 0x9E3779B1)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x21F0AAAD);
  value = Math.imul(value ^ (value >>> 15), 0x735A2D97);
  return ((value ^ (value >>> 15)) >>> 0) / 4294967296;
}

export function createEdition(seed) {
  const normalized = normalizeSeed(seed);
  if (!normalized) throw new RangeError('Invalid edition seed');
  const value = Number.parseInt(normalized, 16);
  const posterIndex = value % POSTERS.length;
  const phase = noise(value, 3) * TAU;
  const lift = noise(value, 5) * 0.045;
  const targets = Array.from({ length: ROWS }, (_, row) => {
    const t = row / (ROWS - 1);
    const wave = Math.sin(t * TAU * (1.7 + posterIndex * .18) + phase);
    const ripple = Math.sin(t * TAU * 3.2 + phase) * .065;
    return .5 + Math.min(t * 11, 1) * (wave * (.19 + lift) + ripple);
  });
  return { seed: normalized, value, posterIndex, poster: POSTERS[posterIndex], targets };
}

export const targetAt = (edition, row) => edition.targets[clamp(row, 0, ROWS - 1)];

export function decodeTrace(trace) {
  if (!Array.isArray(trace) || trace.length !== ROWS) return null;
  for (const point of trace) {
    if (!Number.isInteger(point) || point < EMPTY || point > 1000) return null;
  }
  return trace;
}

export function realRound(trace) {
  return trace.filter((point) => point !== EMPTY).length >= 18;
}

export function measureRow(edition, row, point) {
  if (point === EMPTY) return { fit: 0, spill: 0, error: 0 };
  const error = point / 1000 - targetAt(edition, row);
  const distance = Math.abs(error);
  return {
    fit: 1 - clamp((distance - .055) / .16, 0, 1),
    spill: clamp((distance - .12) / .09, 0, 1),
    error
  };
}

export function scoreTrace(edition, trace) {
  let fit = 0;
  let spill = 0;
  let stamped = 0;
  for (const [row, point] of trace.entries()) {
    const quality = measureRow(edition, row, point);
    fit += quality.fit;
    spill += quality.spill;
    if (point !== EMPTY) stamped++;
  }
  const printed = Math.round(fit / ROWS * 100);
  const clean = Math.round((1 - spill / ROWS) * 100);
  const score = Math.round((fit / ROWS) * (1 - .35 * spill / ROWS) * 100);
  return { score, printed, clean, stamped };
}
