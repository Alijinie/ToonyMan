import {
  callability,
  getLaunchParams,
  isBridgeAvailable,
  request,
  send,
} from '@alien-id/miniapps-bridge';

function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function detectMiniAppSession() {
  const bridgeAvailable = isBridgeAvailable();
  const launchParams = getLaunchParams();
  const authToken = launchParams?.authToken || '';

  if (!bridgeAvailable && !authToken) {
    return null;
  }

  const claims = decodeJwtPayload(authToken);
  return {
    mode: 'miniapp',
    bridgeAvailable,
    authToken,
    contractVersion: launchParams?.contractVersion,
    hostAppVersion: launchParams?.hostAppVersion,
    platform: launchParams?.platform,
    startParam: launchParams?.startParam,
    safeAreaInsets: launchParams?.safeAreaInsets,
    displayMode: launchParams?.displayMode ?? 'standard',
    unverifiedSubject: typeof claims?.sub === 'string' ? claims.sub : null,
  };
}

export function applySafeAreaInsets(insets, root = document.documentElement) {
  if (!insets || !root?.style) return;
  const toPx = (val) => `${Math.max(0, Number(val) || 0)}px`;
  root.style.setProperty('--safe-top', toPx(insets.top));
  root.style.setProperty('--safe-right', toPx(insets.right));
  root.style.setProperty('--safe-bottom', toPx(insets.bottom));
  root.style.setProperty('--safe-left', toPx(insets.left));
}

export function signalMiniAppReady(contractVersion) {
  return send.ifAvailable('app:ready', {}, { version: contractVersion });
}

export function canRequestPayment(contractVersion) {
  const status = callability('payment:request', { version: contractVersion });
  return Boolean(status?.callable);
}

export async function payWithAlienBridge({
  recipient,
  amount,
  token = 'ALIEN',
  network = 'alien',
  invoice,
  item,
  test,
  contractVersion,
  timeout = 120000,
}) {
  const status = callability('payment:request', { version: contractVersion });
  if (!status?.callable) {
    return {
      ok: false,
      reason: status?.reason ?? 'no-bridge',
      error: new Error(
        status?.reason === 'host-outdated'
          ? 'Please update the Alien app to complete payments.'
          : 'Open Toon Man inside the Alien app to deposit ALIEN.',
      ),
    };
  }

  const payload = {
    recipient,
    amount: String(amount),
    token,
    network,
    invoice,
    ...(item ? { item } : {}),
    ...(test ? { test } : {}),
  };

  const result = await request.ifAvailable(
    'payment:request',
    payload,
    'payment:response',
    { timeout, version: contractVersion },
  );

  if (!result.ok) {
    return {
      ok: false,
      reason: 'bridge-error',
      error: result.error,
    };
  }

  return {
    ok: result.data?.status === 'paid',
    status: result.data?.status ?? 'failed',
    txHash: result.data?.txHash,
    errorCode: result.data?.errorCode,
  };
}

export function openMiniAppLink(url, openMode = 'internal', contractVersion) {
  return send.ifAvailable(
    'link:open',
    { url, openMode },
    { version: contractVersion },
  );
}
