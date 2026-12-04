const TAP_SECONDS = 0.078;
const LIFT_SECONDS = 0.112;
const MAX_TAP_LATENCY_MS = 100;

function makeTap(context, complete = false) {
  const length = Math.ceil((complete ? LIFT_SECONDS : TAP_SECONDS) * context.sampleRate);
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
    const body = Math.sin(Math.PI * 2 * ((complete ? 121 : 142) * time - 410 * time * time));
    const fiber = complete ? .12 * filtered * Math.exp(-160 * Math.abs(time - .023)) : 0;
    samples[index] = envelope * (0.17 * body * Math.exp(-time * 44) + 0.22 * filtered * Math.exp(-time * 95) + fiber);
  }
  return tap;
}

function pulse(telegram, complete) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const feedback = telegram?.HapticFeedback ?? telegram;
  try {
    if (feedback?.impactOccurred && telegram?.isVersionAtLeast?.('6.1') !== false) {
      feedback.impactOccurred(complete ? 'medium' : 'light');
      return;
    }
  } catch {
    // Some in-app clients expose a bridge before the feedback method is available.
  }
  navigator.vibrate?.(complete ? 20 : 12);
}

export function createPrintFeedback() {
  let context;
  let tap;
  let lift;
  let starting;

  function prime(sound) {
    if (!sound) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      context ??= new Audio();
      tap ??= makeTap(context);
      lift ??= makeTap(context, true);
      if (context.state !== 'running') {
        starting ??= context.resume().catch(() => {}).finally(() => { starting = undefined; });
      }
    } catch {
      // Stamping remains functional when a client blocks audio output.
    }
  }

  function playTap(complete) {
    const buffer = complete ? lift : tap;
    if (!buffer || context.state !== 'running') return;
    const voice = context.createBufferSource();
    voice.buffer = buffer;
    voice.connect(context.destination);
    voice.onended = () => voice.disconnect();
    voice.start();
  }

  function stamp({ sound = false, haptics = false, telegram, complete = false } = {}) {
    if (haptics) pulse(telegram, complete);
    if (!sound) return;
    prime(true);
    if (!starting) {
      playTap(complete);
      return;
    }
    const releasedAt = performance.now();
    starting.then(() => {
      if (performance.now() - releasedAt < MAX_TAP_LATENCY_MS) playTap(complete);
    });
  }

  return { prime, stamp };
}
