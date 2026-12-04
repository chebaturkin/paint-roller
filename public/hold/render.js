import { BOARD, PALETTES, stampRadiusAt } from './rules.js';

const TURN = Math.PI * 2;
const EDGE_STEPS = 96;
const STOCK_CELL = 50;
const PIGMENT_TILE = 317;
const HATCH_TILE = 28;

function seededRandom(seed) {
  let state = 2166136261;
  for (const character of String(seed)) {
    state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  }
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeSurface(document, size = BOARD, alpha = true, willReadFrequently = false) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  return canvas.getContext('2d', { alpha, willReadFrequently });
}

function makePaper(ctx, sheetKey) {
  const random = seededRandom(sheetKey);
  const columns = Math.ceil(BOARD / STOCK_CELL) + 1;
  const mottling = Array.from({ length: columns ** 2 }, () => (random() - 0.5) * 11);
  const photo = ctx.createImageData(BOARD, BOARD);
  const pixels = photo.data;
  let offset = 0;
  for (let y = 0; y < BOARD; y += 1) {
    const row = Math.floor(y / STOCK_CELL) * columns;
    const verticalMix = (y % STOCK_CELL) / STOCK_CELL;
    for (let x = 0; x < BOARD; x += 1) {
      const cell = row + Math.floor(x / STOCK_CELL);
      const horizontalMix = (x % STOCK_CELL) / STOCK_CELL;
      const top = mottling[cell] * (1 - horizontalMix) + mottling[cell + 1] * horizontalMix;
      const lower = mottling[cell + columns] * (1 - horizontalMix) + mottling[cell + columns + 1] * horizontalMix;
      const tone = top * (1 - verticalMix) + lower * verticalMix + (random() - 0.5) * 13;
      pixels[offset++] = 248 + tone;
      pixels[offset++] = 235 + tone;
      pixels[offset++] = 211 + tone;
      pixels[offset++] = 255;
    }
  }
  ctx.putImageData(photo, 0, 0);

  // Pale fibers and dark flecks share the stock seed, so a replay uses the same paper.
  for (const color of ['rgba(255,251,232,.35)', 'rgba(107,73,43,.12)']) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let fiber = 0; fiber < 1900; fiber += 1) {
      const x = random() * BOARD;
      const y = random() * BOARD;
      ctx.moveTo(x, y);
      ctx.lineTo(x + 1 + random() * 5, y + (random() - 0.5) * 5);
    }
    ctx.stroke();
  }
}

function makeTarget(shapes) {
  const target = new Path2D();
  for (const { kind, x, y, rx, ry, angle = 0, corner = 0 } of shapes) {
    const part = new Path2D();
    if (kind === 'ellipse') {
      part.ellipse(x, y, rx, ry, angle, 0, TURN);
      part.closePath();
      target.addPath(part);
    } else {
      part.roundRect(-rx, -ry, rx * 2, ry * 2, corner);
      target.addPath(part, new DOMMatrix().translate(x, y).rotate(angle * 180 / Math.PI));
    }
  }
  return target;
}

function makeGuide(ctx, target) {
  ctx.clearRect(0, 0, BOARD, BOARD);
  ctx.save();
  ctx.strokeStyle = '#4d5e83';
  ctx.lineWidth = 9;
  ctx.setLineDash([16, 11]);
  ctx.stroke(target);
  // The cut removes dashes within overlapping shapes and leaves the union's outside edge.
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fill(target);
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = 'rgba(67,83,119,.065)';
  ctx.fill(target);
  ctx.restore();
}

function makePigment(ctx, document, color) {
  const tile = makeSurface(document, PIGMENT_TILE);
  const random = seededRandom(color);
  const photo = tile.createImageData(PIGMENT_TILE, PIGMENT_TILE);
  for (let index = 3; index < photo.data.length; index += 4) {
    const grain = random();
    const density = 155 + 95 * Math.sqrt(grain);
    photo.data[index] = grain < 0.026 ? grain * 2750 : density;
  }
  tile.putImageData(photo, 0, 0);
  tile.globalCompositeOperation = 'source-in';
  tile.fillStyle = color;
  tile.fillRect(0, 0, PIGMENT_TILE, PIGMENT_TILE);
  return ctx.createPattern(tile.canvas, 'repeat');
}

function makeImpression(stamp, index) {
  const [x, y] = stamp;
  const shape = new Path2D();
  let extent = 0;
  for (let step = 0; step < EDGE_STEPS; step += 1) {
    const angle = step * TURN / EDGE_STEPS;
    const radius = stampRadiusAt(stamp, index, angle);
    const edgeX = x + Math.cos(angle) * radius;
    const edgeY = y + Math.sin(angle) * radius;
    if (step === 0) shape.moveTo(edgeX, edgeY);
    else shape.lineTo(edgeX, edgeY);
    extent = Math.max(extent, radius);
  }
  shape.closePath();
  return { x, y, extent, shape };
}

function printImpression(ctx, impression, pigment, preview = false) {
  const { x, y, extent, shape } = impression;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = preview ? 0.64 : 1;
  ctx.fillStyle = pigment;
  ctx.fill(shape);
  ctx.clip(shape);
  const rim = ctx.createRadialGradient(x, y, extent * .62, x, y, extent);
  rim.addColorStop(0, 'rgba(48,28,12,0)');
  rim.addColorStop(.82, 'rgba(48,28,12,.06)');
  rim.addColorStop(1, 'rgba(48,28,12,.19)');
  ctx.fillStyle = rim;
  ctx.fillRect(x - extent, y - extent, extent * 2, extent * 2);
  ctx.strokeStyle = preview ? 'rgba(78,48,30,.35)' : 'rgba(62,37,19,.17)';
  ctx.lineWidth = preview ? 4 : 2;
  ctx.stroke(shape);
  ctx.restore();
}

function makeHatch(ctx, document, background, line, rising) {
  const tile = makeSurface(document, HATCH_TILE);
  tile.fillStyle = background;
  tile.fillRect(0, 0, HATCH_TILE, HATCH_TILE);
  if (rising) {
    tile.translate(0, HATCH_TILE);
    tile.scale(1, -1);
  }
  tile.strokeStyle = line;
  tile.lineWidth = 5;
  tile.beginPath();
  for (const offset of [-HATCH_TILE, 0, HATCH_TILE]) {
    tile.moveTo(offset, 0);
    tile.lineTo(offset + HATCH_TILE, HATCH_TILE);
  }
  tile.stroke();
  return ctx.createPattern(tile.canvas, 'repeat');
}

function drawHatch(ctx, scratch, pattern, inside, outside) {
  scratch.clearRect(0, 0, BOARD, BOARD);
  scratch.save();
  scratch.fillStyle = pattern;
  scratch.fillRect(0, 0, BOARD, BOARD);
  scratch.globalCompositeOperation = 'destination-in';
  scratch.fill(inside);
  scratch.globalCompositeOperation = 'destination-out';
  scratch.fill(outside);
  scratch.restore();
  ctx.drawImage(scratch.canvas, 0, 0);
}

function drawCursor(ctx, { x, y }) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 16, 0, TURN);
  ctx.moveTo(x - 24, y);
  ctx.lineTo(x - 10, y);
  ctx.moveTo(x + 10, y);
  ctx.lineTo(x + 24, y);
  ctx.moveTo(x, y - 24);
  ctx.lineTo(x, y - 10);
  ctx.moveTo(x, y + 10);
  ctx.lineTo(x, y + 24);
  ctx.strokeStyle = '#fff6e3';
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.strokeStyle = '#2c2119';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();
}

export function createSheetRenderer(canvas) {
  const document = canvas.ownerDocument;
  canvas.width = canvas.height = BOARD;
  const visible = canvas.getContext('2d', { alpha: false });
  const paper = makeSurface(document, BOARD, false);
  const drySheet = makeSurface(document, BOARD, false);
  const cleanOutput = makeSurface(document, BOARD, false, true);
  const pigments = new Map();
  let guide;
  let analysisScratch;
  let missedHatch;
  let spillHatch;
  let sheetKey;
  let target;
  let baseKey;
  let cleanKey;
  let cleanPixels;

  function prepareSheet(sheet) {
    if (target && sheet.key === sheetKey) return;
    sheetKey = sheet.key;
    makePaper(paper, sheetKey);
    target = makeTarget(sheet.shapes);
    if (guide) makeGuide(guide, target);
    baseKey = undefined;
    cleanKey = undefined;
    cleanPixels = undefined;
  }

  function pigmentFor(palette) {
    const color = (Object.hasOwn(PALETTES, palette) ? PALETTES[palette] : PALETTES.soot).color;
    if (!pigments.has(color)) pigments.set(color, makePigment(drySheet, document, color));
    return pigments.get(color);
  }

  function drawDry(ctx, trace, pigment, guides, analysis) {
    ctx.drawImage(paper.canvas, 0, 0);
    if (guides) {
      if (!guide) {
        guide = makeSurface(document);
        makeGuide(guide, target);
      }
      ctx.drawImage(guide.canvas, 0, 0);
    }
    const impressions = trace.map(makeImpression);
    for (const impression of impressions) printImpression(ctx, impression, pigment);
    if (analysis) {
      if (!analysisScratch) {
        analysisScratch = makeSurface(document);
        missedHatch = makeHatch(analysisScratch, document, 'rgba(38,106,96,.18)', 'rgba(23,100,89,.84)', true);
        spillHatch = makeHatch(analysisScratch, document, 'rgba(151,44,31,.27)', '#ffe5b5', false);
      }
      const coverage = new Path2D();
      for (const { shape } of impressions) coverage.addPath(shape);
      drawHatch(ctx, analysisScratch, missedHatch, target, coverage);
      if (impressions.length) drawHatch(ctx, analysisScratch, spillHatch, coverage, target);
    }
  }

  function geometryKey(palette, trace) {
    return `${palette}:${trace.map(([x, y, ms]) => `${x},${y},${ms}`).join(';')}`;
  }

  function prepareClean(trace, palette) {
    const key = geometryKey(palette, trace);
    if (key !== cleanKey) {
      drawDry(cleanOutput, trace, pigmentFor(palette), false, false);
      cleanPixels = cleanOutput.getImageData(0, 0, BOARD, BOARD);
      cleanKey = key;
    }
  }

  return {
    render({ sheet, trace, preview = null, analysis = false, cursor = null, palette = 'soot', guides = true }) {
      prepareSheet(sheet);
      if (!guides && !analysis && !preview && !cursor) {
        prepareClean(trace, palette);
        visible.putImageData(cleanPixels, 0, 0);
        return;
      }
      const pigment = pigmentFor(palette);
      const key = `${guides}:${analysis}:${geometryKey(palette, trace)}`;
      if (key !== baseKey) {
        drawDry(drySheet, trace, pigment, guides, analysis);
        baseKey = key;
      }
      visible.drawImage(drySheet.canvas, 0, 0);
      if (preview) printImpression(visible, makeImpression(preview, trace.length), pigment, true);
      if (cursor) drawCursor(visible, cursor);
    },
    png({ sheet, trace, palette = 'soot' }) {
      prepareSheet(sheet);
      prepareClean(trace, palette);
      return cleanOutput.canvas.toDataURL('image/png');
    },
    proof({ sheet, trace, palette }) {
      prepareSheet(sheet);
      const size = 220;
      const proof = makeSurface(document, size, false);
      proof.scale(size / BOARD, size / BOARD);
      drawDry(proof, trace, pigmentFor(palette), false, false);
      return proof.canvas.toDataURL('image/png');
    },
  };
}
