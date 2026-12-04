const launchParams = new URLSearchParams(location.hash.slice(1));
const launchFromTelegram = launchParams.has('tgWebAppVersion') || launchParams.has('tgWebAppData');

export const hasInvite = (code) => typeof code === 'string' && /^p_[a-f0-9]{24}$/.test(code);
export const expectTelegramClient = launchFromTelegram || Boolean(window.Telegram?.WebApp?.initData);

function loadClient(onLateReady) {
  if (window.Telegram?.WebApp || !launchFromTelegram) return Promise.resolve(window.Telegram?.WebApp ?? null);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      resolve(null);
    }, 4200);
    function done() {
      clearTimeout(deadline);
      const client = window.Telegram?.WebApp ?? null;
      if (!timedOut) resolve(client);
      else if (client) onLateReady?.();
    }
    script.src = 'https://telegram.org/js/telegram-web-app.js?65';
    script.addEventListener('load', done, { once: true });
    script.addEventListener('error', done, { once: true });
    document.head.append(script);
  });
}

export async function connectTelegram({ color = '#F7F5EF', lockVerticalSwipes = true, onLateReady } = {}) {
  const client = await loadClient(onLateReady);
  if (!client || (!client.initData && !launchFromTelegram)) return null;
  const updateInsets = () => {
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const safe = client.safeAreaInset?.[side] ?? 0;
      const content = client.contentSafeAreaInset?.[side] ?? 0;
      document.documentElement.style.setProperty(`--telegram-${side}`, `${safe + content}px`);
    }
  };
  updateInsets();
  client.onEvent?.('safeAreaChanged', updateInsets);
  client.onEvent?.('contentSafeAreaChanged', updateInsets);
  client.ready?.();
  client.expand?.();
  if (client.isVersionAtLeast?.('6.10')) client.setHeaderColor?.(color);
  if (client.isVersionAtLeast?.('7.10')) client.setBottomBarColor?.(color);
  if (lockVerticalSwipes && client.isVersionAtLeast?.('7.7')) client.disableVerticalSwipes?.();
  return client;
}

export function telegramCall(client, action, values = {}) {
  return new Promise((resolve, reject) => {
    if (!client?.Serverless?.call || !client?.initData) {
      reject(new Error('Telegram Serverless unavailable'));
      return;
    }
    const deadline = setTimeout(() => reject(new Error('Telegram Serverless timeout')), 3800);
    try {
      client.Serverless.call('press', { action, ...values }, (error, response) => {
        clearTimeout(deadline);
        if (error || !response) reject(Object.assign(new Error(error?.message ?? 'Missing response'), { code: error?.parameters?.code }));
        else resolve(response);
      });
    } catch (error) {
      clearTimeout(deadline);
      reject(error);
    }
  });
}
