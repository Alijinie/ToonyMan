import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isBridgeAvailable: vi.fn(),
  getLaunchParams: vi.fn(),
  callability: vi.fn(),
  request: {
    ifAvailable: vi.fn(),
  },
  send: {
    ifAvailable: vi.fn(),
  },
}));

vi.mock('@alien-id/miniapps-bridge', () => mocks);

import {
  applySafeAreaInsets,
  detectMiniAppSession,
  payWithAlienBridge,
} from './miniapp.js';

function makeFakeJwt(payload) {
  const encode = (obj) =>
    btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'RS256' })}.${encode(payload)}.sig`;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('miniapp bridge adapter', () => {
  it('returns null outside Alien App when neither bridge nor token exists', () => {
    mocks.isBridgeAvailable.mockReturnValue(false);
    mocks.getLaunchParams.mockReturnValue(undefined);
    expect(detectMiniAppSession()).toBeNull();
  });

  it('detects Mini App session and decodes unverified subject for initial display', () => {
    const token = makeFakeJwt({ sub: 'alien-miniapp-user-42' });
    mocks.isBridgeAvailable.mockReturnValue(true);
    mocks.getLaunchParams.mockReturnValue({
      authToken: token,
      contractVersion: '1.5.0',
      platform: 'ios',
      startParam: 'deposit',
      safeAreaInsets: { top: 44, right: 0, bottom: 34, left: 0 },
    });

    const session = detectMiniAppSession();
    expect(session).toMatchObject({
      mode: 'miniapp',
      bridgeAvailable: true,
      authToken: token,
      contractVersion: '1.5.0',
      platform: 'ios',
      startParam: 'deposit',
      unverifiedSubject: 'alien-miniapp-user-42',
    });
  });

  it('applies safe-area insets as CSS custom properties', () => {
    const style = { setProperty: vi.fn() };
    applySafeAreaInsets({ top: 47, right: 0, bottom: 34, left: 0 }, { style });
    expect(style.setProperty).toHaveBeenCalledWith('--safe-top', '47px');
    expect(style.setProperty).toHaveBeenCalledWith('--safe-bottom', '34px');
  });

  it('refuses payments gracefully when running outside the Alien bridge', async () => {
    mocks.callability.mockReturnValue({ callable: false, reason: 'no-bridge' });
    const result = await payWithAlienBridge({
      recipient: '0000000e040000000000209d894165ef',
      amount: '1000000000',
      invoice: 'inv-1',
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('no-bridge');
    expect(mocks.request.ifAvailable).not.toHaveBeenCalled();
  });

  it('sends native ALIEN payment requests through payment:request', async () => {
    mocks.callability.mockReturnValue({ callable: true });
    mocks.request.ifAvailable.mockResolvedValue({
      ok: true,
      data: { status: 'paid', txHash: '0xabc123' },
    });

    const result = await payWithAlienBridge({
      recipient: '0000000e040000000000209d894165ef',
      amount: '5000000000',
      invoice: 'inv-5',
      contractVersion: '1.5.0',
    });

    expect(mocks.request.ifAvailable).toHaveBeenCalledWith(
      'payment:request',
      expect.objectContaining({
        recipient: '0000000e040000000000209d894165ef',
        amount: '5000000000',
        token: 'ALIEN',
        network: 'alien',
        invoice: 'inv-5',
      }),
      'payment:response',
      expect.objectContaining({ version: '1.5.0' }),
    );
    expect(result).toEqual({
      ok: true,
      status: 'paid',
      txHash: '0xabc123',
      errorCode: undefined,
    });
  });
});
