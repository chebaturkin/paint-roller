const launchParams = new URLSearchParams(location.hash.slice(1));
const launchFromTelegram = launchParams.has('tgWebAppVersion') || launchParams.has('tgWebAppData');
const signedData = new URLSearchParams(launchParams.get('tgWebAppData') ?? '');

export const hasInvite = (code) => typeof code === 'string' && /^p_[a-f0-9]{24}$/.test(code);
export const incomingInvite = hasInvite(window.Telegram?.WebApp?.initDataUnsafe?.start_param)
  || hasInvite(signedData.get('start_param'));

function loadClient() {
  if (window.Telegram?.WebApp || !launchFromTelegram) return Promise.resolve(window.Telegram?.WebApp ?? null);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    const deadline = setTimeout(() => resolve(null), 4200);
    function done() {
      clearTimeout(deadline);
      resolve(window.Telegram?.WebApp ?? null);
    }
    script.src = 'https://telegram.org/js/telegram-web-app.js?62';
    script.addEventListener('load', done, { once: true });
    script.addEventListener('error', done, { once: true });
    document.head.append(script);
  });
}

export async function connectTelegram() {
  const client = await loadClient();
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
  if (client.isVersionAtLeast?.('6.10')) client.setHeaderColor?.('#F2EFE6');
  if (client.isVersionAtLeast?.('7.10')) client.setBottomBarColor?.('#F2EFE6');
  if (client.isVersionAtLeast?.('7.7')) client.disableVerticalSwipes?.();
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
