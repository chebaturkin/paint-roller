const TAP_SECONDS = 0.078;
const MAX_TAP_LATENCY_MS = 100;

function makeTap(context) {
  const length = Math.ceil(TAP_SECONDS * context.sampleRate);
  const tap = context.createBuffer(1, length, context.sampleRate);
  const samples = tap.getChannelData(0);
  let seed = 1279;
  let filtered = 0;
  // One short rubber contact: a low body with lightly filtered paper noise.
  for (let index = 0; index < length; index += 1) {
    const time = index / context.sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    filtered += 0.28 * (seed / 2147483648 - 1 - filtered);
    const envelope = Math.min(1, time * 2200) * (1 - index / length) ** 2;
    const body = Math.sin(Math.PI * 2 * (142 * time - 410 * time * time));
    samples[index] = envelope * (0.17 * body * Math.exp(-time * 44) + 0.22 * filtered * Math.exp(-time * 95));
  }
  return tap;
}

function pulse(telegram) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const feedback = telegram?.HapticFeedback ?? telegram;
  try {
    if (feedback?.impactOccurred && telegram?.isVersionAtLeast?.('6.1') !== false) {
      feedback.impactOccurred('light');
      return;
    }
  } catch {
    // Some in-app clients expose a bridge before the feedback method is available.
  }
  navigator.vibrate?.(12);
}

export function createPrintFeedback() {
  let context;
  let tap;
  let starting;

  function prime(sound) {
    if (!sound) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      context ??= new Audio();
      tap ??= makeTap(context);
      if (context.state !== 'running') {
        starting ??= context.resume().catch(() => {}).finally(() => { starting = undefined; });
      }
    } catch {
      // Stamping remains functional when a client blocks audio output.
    }
  }

  function playTap() {
    if (!tap || context.state !== 'running') return;
    const voice = context.createBufferSource();
    voice.buffer = tap;
    voice.connect(context.destination);
    voice.onended = () => voice.disconnect();
    voice.start();
  }

  function stamp({ sound = false, haptics = false, telegram } = {}) {
    if (haptics) pulse(telegram);
    if (!sound) return;
    prime(true);
    if (!starting) {
      playTap();
      return;
    }
    const releasedAt = performance.now();
    starting.then(() => {
      if (performance.now() - releasedAt < MAX_TAP_LATENCY_MS) playTap();
    });
  }

  return { prime, stamp };
}
