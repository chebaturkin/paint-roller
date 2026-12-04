import { BOARD, PALETTES, radiusFor } from './rules.js';

const NOTICE_MS = 140;
const ENTER_MS = 190;
const EXIT_MS = 110;
const LIFT_MS = 225;
const OUT = 'cubic-bezier(.22,.75,.32,1)';
const FADE_IN = [{ opacity: .44, translate: '0 4px' }, { opacity: 1, translate: 'none' }];
const FADE_OUT = [{ opacity: 1 }, { opacity: 0 }];

export function printMotion(reduced, paper, roller, lift) {
  const running = new Map();

  function stop(node) {
    const current = running.get(node);
    if (!current) return;
    running.delete(node);
    current.animation.cancel();
    current.finish?.();
  }

  function play(node, frames, duration, finish) {
    stop(node);
    if (reduced.matches || document.hidden || !node.animate) {
      finish?.();
      return;
    }
    const animation = node.animate(frames, { duration, easing: OUT });
    running.set(node, { animation, finish });
    animation.onfinish = () => {
      if (running.get(node)?.animation === animation) stop(node);
    };
  }

  function enter(node, duration = ENTER_MS) {
    play(node, FADE_IN, duration);
  }

  function show(node, visible, outgoing = false) {
    stop(node);
    if (visible) {
      if (!node.hidden) return;
      node.hidden = false;
      enter(node);
    } else if (!node.hidden && outgoing) {
      node.inert = true;
      play(node, FADE_OUT, EXIT_MS, () => {
        node.hidden = true;
        node.inert = false;
      });
    } else node.hidden = true;
  }

  function showPanel(node, visible) {
    stop(node);
    if (visible || node.hidden) {
      show(node, visible);
      return;
    }
    node.dataset.leaving = '';
    node.inert = true;
    play(node, FADE_OUT, EXIT_MS, () => {
      node.hidden = true;
      node.inert = false;
      delete node.dataset.leaving;
    });
  }

  function retire(nodes) {
    const visible = nodes.filter(node => !node.hidden);
    if (!visible.length) return;
    const host = visible[0].parentElement.getBoundingClientRect();
    const positions = visible.map(node => {
      stop(node);
      return node.getBoundingClientRect();
    });
    for (const [index, node] of visible.entries()) {
      const { top, left, width } = positions[index];
      node.dataset.retiring = '';
      node.inert = true;
      node.style.setProperty('--exit-y', `${top - host.top}px`);
      node.style.setProperty('--exit-x', `${left - host.left}px`);
      node.style.setProperty('--exit-width', `${width}px`);
      play(node, FADE_OUT, EXIT_MS, () => {
        node.hidden = true;
        node.inert = false;
        delete node.dataset.retiring;
        for (const property of ['--exit-y', '--exit-x', '--exit-width']) node.style.removeProperty(property);
      });
    }
  }

  function message(node, text) {
    if (node.textContent === text) return;
    node.textContent = text;
    if (text) enter(node, NOTICE_MS);
    else stop(node);
  }

  function paperTop() {
    return paper.getBoundingClientRect().top + window.scrollY;
  }

  function movePaper(previousTop) {
    stop(paper);
    const delta = previousTop - paperTop();
    if (Math.abs(delta) > 2) {
      play(paper, [{ translate: `0 ${delta}px` }, { translate: 'none' }], ENTER_MS);
    }
  }

  function roll(x, y, duration, palette) {
    if (reduced.matches || document.hidden) return;
    if (running.has(roller)) stop(roller);
    const radius = radiusFor(duration);
    roller.hidden = false;
    roller.style.setProperty('--roller-x', `${100 * x / BOARD}%`);
    roller.style.setProperty('--roller-y', `${100 * (y - radius * .15 + (radius - radiusFor(0)) * .55) / BOARD}%`);
    roller.style.setProperty('--roller-width', `${205 * radius / BOARD}%`);
    roller.style.setProperty('--roller-ink', PALETTES[palette].color);
  }

  function liftRoller() {
    if (roller.hidden || running.has(roller)) return;
    play(roller, [
      { opacity: 1, translate: '0 0' },
      { opacity: 0, translate: '0 -9px', scale: '1 .55' }
    ], EXIT_MS, () => { roller.hidden = true; });
  }

  function uncover() {
    if (reduced.matches || document.hidden) return;
    stop(lift);
    lift.hidden = false;
    play(lift, [
      { translate: '-46% 0', opacity: .92 },
      { translate: '18% 0', opacity: .72, offset: .62 },
      { translate: '57% 0', opacity: 0 }
    ], LIFT_MS, () => { lift.hidden = true; });
  }

  function clearPaper() {
    stop(paper);
    stop(roller);
    stop(lift);
    roller.hidden = true;
    lift.hidden = true;
  }

  function finish() {
    for (const node of running.keys()) stop(node);
    clearPaper();
  }

  function disclosure(details, summary, contents) {
    summary.addEventListener('click', event => {
      if (reduced.matches) return;
      event.preventDefault();
      const closing = contents.inert;
      stop(contents);
      if (!details.open || closing) {
        details.open = true;
        enter(contents);
      } else {
        contents.inert = true;
        play(contents, FADE_OUT, EXIT_MS, () => {
          details.open = false;
          contents.inert = false;
        });
      }
    });
  }

  return { enter, show, showPanel, retire, message, paperTop, movePaper, roll, liftRoller, uncover, clearPaper, finish, disclosure };
}
