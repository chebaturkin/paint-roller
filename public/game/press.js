import { EMPTY, ROWS, clamp, measureRow, noise, targetAt } from './engine.js';

export const WIDTH = 640;
export const HEIGHT = 628;
const POSTER_W = 480;
const POSTER_H = 660;
const ART_TOP = 142;
const ART_END = 525;
const SLICE = (ART_END - ART_TOP) / ROWS;
const TRACK_X = 64;
const TRACK_W = 512;
const NIP = 438;
const TAU = Math.PI * 2;

const trackX = (t) => TRACK_X + TRACK_W * t;
export const trackPoint = (fraction) => clamp((fraction * WIDTH - TRACK_X) / TRACK_W, 0, 1);

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function shape(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function circle(ctx, x, y, size) {
  ctx.beginPath();
  ctx.arc(x, y, size, 0, TAU);
  ctx.fill();
}

function rule(ctx, x, y, endX, endY) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.stroke();
}

function label(ctx, content, x, y, font, color, alignment = 'left') {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = alignment;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(content, x, y);
}

function orbit(ctx, ink, accent) {
  ctx.save();
  ctx.translate(237, 337);
  ctx.rotate(-.43);
  for (let index = 0; index < 17; index++) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.4 + (index % 3) * .55;
    ctx.beginPath();
    const offset = (index - 8) * 11.6;
    ctx.ellipse(offset * .82, offset * .28, 79 + index * 3.65, 156 - index * 4.65, index * .035, 0, TAU);
    ctx.stroke();
  }
  ctx.fillStyle = accent;
  circle(ctx, 71, -99, 32);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.6;
  for (let offset = -5; offset <= 5; offset++) rule(ctx, -133, offset * 4, -93, offset * 4);
  ctx.restore();
}

function signal(ctx, ink, accent, paper) {
  for (let index = 0; index < 11; index++) {
    ctx.save();
    ctx.translate(238, 333);
    ctx.rotate(index * Math.PI / 11);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    shape(ctx, -158, -20 + index * .25, 316, 40, 20);
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = paper;
  circle(ctx, 239, 333, 52);
  ctx.fillStyle = accent;
  circle(ctx, 239, 333, 35);
  ctx.fillStyle = paper;
  circle(ctx, 239, 333, 6);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  rule(ctx, 239, 162, 239, 506);
}

function tide(ctx, ink, accent) {
  ctx.save();
  ctx.translate(240, 329);
  ctx.rotate(-.28);
  for (let index = 0; index < 19; index++) {
    const y = index * 12.2 - 110;
    ctx.strokeStyle = index < 3 ? accent : ink;
    ctx.lineWidth = 2.9 + (index % 4) * .75;
    ctx.beginPath();
    ctx.moveTo(-145 + index * 1.1, y);
    ctx.bezierCurveTo(-99, y - 93, -20, y + 93, 37, y + 2);
    ctx.bezierCurveTo(83, y - 68, 109, y - 48, 143 - index * 1.4, y - 6);
    ctx.stroke();
  }
  ctx.fillStyle = accent;
  circle(ctx, 100, -102, 24);
  ctx.restore();
}

function printArtwork(edition) {
  const { poster, value } = edition;
  const base = surface(POSTER_W, POSTER_H);
  const ground = base.getContext('2d');
  ground.fillStyle = poster.paper;
  ground.fillRect(0, 0, POSTER_W, POSTER_H);
  for (let dot = 0; dot < 5400; dot++) {
    ground.fillStyle = dot % 7 === 0 ? '#fffaff60' : '#7454241a';
    const scale = noise(value, dot + 19) * 1.7 + .25;
    ground.fillRect(noise(value, dot + 5200) * POSTER_W, noise(value, dot + 10505) * POSTER_H, scale * 1.25, scale);
  }
  ground.strokeStyle = `${poster.dark}a0`;
  ground.lineWidth = 1;
  rule(ground, 37, 45, 445, 45);
  rule(ground, 37, 556, 445, 556);
  for (const [x, y] of [[22, 30], [458, 30], [22, 636], [458, 636]]) {
    rule(ground, x - 5, y, x + 5, y);
    rule(ground, x, y - 5, x, y + 5);
  }
  label(ground, 'ВАЛИК  /  ЭСТАМП', 38, 33, '10px monospace', poster.dark);
  label(ground, `ЛИСТ  ${poster.roman}`, 444, 33, '10px monospace', poster.dark, 'right');
  label(ground, poster.name.toLocaleUpperCase('ru'), 32, 127, '900 87px Manrope, system-ui', poster.dark);
  label(ground, poster.label, 38, 585, '12px monospace', poster.dark);
  label(ground, edition.seed.toUpperCase(), 444, 585, '11px monospace', poster.dark, 'right');
  for (let index = 0; index < 28; index++) {
    if (noise(value, index) < .19) continue;
    ground.fillStyle = poster.dark;
    ground.fillRect(38 + index * 3.2, 602, index % 3 === 0 ? 2 : 1, 15);
  }
  const color = surface(POSTER_W, POSTER_H);
  const colorCtx = color.getContext('2d');
  ([orbit, signal, tide][edition.posterIndex])(colorCtx, poster.ink, poster.accent, poster.paper);
  colorCtx.globalCompositeOperation = 'destination-out';
  for (let dot = 0; dot < 8000; dot++) {
    colorCtx.fillStyle = dot % 3 === 0 ? '#0006' : '#0003';
    const scale = noise(value, dot + 53) * 1.65 + .22;
    colorCtx.fillRect(noise(value, dot + 3200) * POSTER_W, noise(value, dot + 13111) * POSTER_H, scale, scale);
  }
  return { base, color, printed: surface(POSTER_W, POSTER_H) };
}

function stamp(art, edition, row, point) {
  if (point === EMPTY) return;
  const { fit, spill, error } = measureRow(edition, row, point);
  const ctx = art.printed.getContext('2d');
  const y = Math.floor(ART_TOP + SLICE * row);
  const height = Math.round(ART_TOP + SLICE * (row + 1)) - y + 1;
  if (fit > 0) {
    ctx.globalAlpha = fit;
    ctx.drawImage(art.color, 0, y, POSTER_W, height, Math.round(error * 70), y, POSTER_W, height);
    ctx.globalAlpha = 1;
  }
  if (spill > 0) {
    ctx.fillStyle = edition.poster.ink;
    ctx.globalAlpha = spill * .83;
    const width = 25 * spill * noise(edition.value, 435 + row);
    ctx.fillRect(error < 0 ? 23 : POSTER_W - 23 - width, y, width, height - 1);
    ctx.globalAlpha = 1;
  }
}

function chamber(ctx, seed) {
  ctx.fillStyle = '#223FBF';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const light = ctx.createRadialGradient(320, 291, 30, 320, 300, 490);
  light.addColorStop(0, '#385ADF');
  light.addColorStop(1, '#1F35A5');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.strokeStyle = '#9DB2FF26';
  ctx.lineWidth = 1;
  for (let x = 25; x < WIDTH; x += 29.5) rule(ctx, x, 0, x, HEIGHT);
  for (let y = 12; y < HEIGHT; y += 29.5) rule(ctx, 0, y, WIDTH, y);
  ctx.fillStyle = '#F9E8A6';
  for (const [x, y] of [[30, 33], [610, 33], [30, 594], [610, 594]]) {
    ctx.fillRect(x - 5, y - .5, 10, 1);
    ctx.fillRect(x - .5, y - 5, 1, 10);
  }
  ctx.strokeStyle = '#9DB2FF40';
  rule(ctx, 48, 565, WIDTH - 48, 565);
  for (let x = 73; x < 575; x += 12) rule(ctx, x, 565, x, x % 48 === 25 ? 575 : 570);
  label(ctx, `ЛИСТ  /  ${seed.slice(-4).toUpperCase()}`, 49, 45, '600 13px monospace', '#D6DFFF');
  label(ctx, '0', 49, 587, '12px monospace', '#D6DFFF');
  label(ctx, '100', 590, 587, '12px monospace', '#D6DFFF', 'right');
}

function paper(ctx, art, x, y, width, height, preview = false) {
  ctx.save();
  ctx.shadowColor = '#111C684f';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 17;
  ctx.drawImage(art.base, x, y, width, height);
  ctx.restore();
  ctx.globalAlpha = preview ? 1 : .15;
  ctx.drawImage(art.color, x, y, width, height);
  ctx.globalAlpha = 1;
  if (!preview) ctx.drawImage(art.printed, x, y, width, height);
}

function roller(ctx, x, y, down) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#182143';
  ctx.fillStyle = '#1A1E2A';
  ctx.fillRect(-21, -22, 42, 15);
  shape(ctx, -45, down ? -14 : -18, 90, 37, 11);
  ctx.fillStyle = down ? '#FE7042' : '#FF7850';
  ctx.shadowBlur = 9;
  ctx.shadowColor = '#121D5F99';
  ctx.shadowOffsetY = 5;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.stroke();
  ctx.strokeStyle = '#FFB18A';
  rule(ctx, -34, -9, 33, -9);
  ctx.strokeStyle = '#AE3318';
  rule(ctx, -34, 13, 33, 13);
  ctx.restore();
}

export function createPress(canvas, edition) {
  const backing = surface(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  canvas.width = WIDTH * 2;
  canvas.height = HEIGHT * 2;
  ctx.scale(2, 2);
  chamber(backing.getContext('2d'), edition.seed);
  const art = printArtwork(edition);
  const begin = () => ctx.drawImage(backing, 0, 0);

  function preview() {
    begin();
    ctx.save();
    ctx.translate(334, 311);
    ctx.rotate(-.122);
    paper(ctx, art, -155, -221, 316, 436, true);
    ctx.restore();
    ctx.save();
    ctx.translate(485, 455);
    ctx.rotate(-.55);
    ctx.fillStyle = '#1A2135';
    shape(ctx, -16, -24, 31, 126, 12);
    ctx.fill();
    ctx.fillStyle = '#30364B';
    shape(ctx, -8, 24, 7, 62, 3);
    ctx.fill();
    roller(ctx, 0, -26, false);
    ctx.restore();
  }

  function frame({ index, cursor, pressing, reduced }) {
    begin();
    const width = 307;
    const height = POSTER_H / POSTER_W * width;
    const y = NIP - ((ART_TOP + (reduced ? ROWS * .43 : index) * SLICE) / POSTER_H) * height;
    paper(ctx, art, (WIDTH - width) / 2, y, width, height);

    ctx.fillStyle = '#182D98';
    ctx.fillRect(0, NIP + 24, WIDTH, HEIGHT - NIP - 24);
    ctx.fillStyle = '#10247e';
    ctx.fillRect(0, NIP + 22, WIDTH, 9);
    ctx.fillStyle = '#8299fb';
    ctx.fillRect(0, NIP + 31, WIDTH, 1);
    ctx.strokeStyle = '#7592f9';
    ctx.lineWidth = 1;
    rule(ctx, TRACK_X, NIP + 86, WIDTH - TRACK_X, NIP + 86);
    for (let tick = 0; tick <= 20; tick++) {
      const x = trackX(tick / 20);
      rule(ctx, x, NIP + 85, x, NIP + (tick % 5 === 0 ? 94 : 89));
    }

    const future = 18;
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#A5B6FFa0';
    ctx.beginPath();
    for (let offset = 0; offset < future; offset++) {
      const itemX = trackX(targetAt(edition, index + offset));
      const itemY = NIP - offset * 7.5;
      if (offset === 0) ctx.moveTo(itemX, itemY);
      else ctx.lineTo(itemX, itemY);
    }
    ctx.stroke();
    const targetX = trackX(targetAt(edition, index));
    ctx.strokeStyle = '#FFE079';
    ctx.lineWidth = 3;
    shape(ctx, targetX - 37, NIP - 26, 74, 54, 17);
    ctx.stroke();
    ctx.fillStyle = '#FFE079';
    circle(ctx, targetX, NIP + 86, 5);
    roller(ctx, trackX(cursor), NIP, pressing);
    ctx.fillStyle = '#FF7850';
    circle(ctx, trackX(cursor), NIP + 111, 4.5);
  }

  function result() {
    const output = surface(POSTER_W, POSTER_H);
    const outputCtx = output.getContext('2d');
    outputCtx.drawImage(art.base, 0, 0);
    outputCtx.drawImage(art.printed, 0, 0);
    return output;
  }

  return { preview, frame, stamp: (row, point) => stamp(art, edition, row, point), result };
}
