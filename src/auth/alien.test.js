import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const client = {
    generateDeeplink: vi.fn(),
    pollAuth: vi.fn(),
    exchangeToken: vi.fn(),
    verifyAuth: vi.fn(),
    getIdToken: vi.fn(),
    getAccessToken: vi.fn(),
    logout: vi.fn(),
  };

  const jwks = {
    get: vi.fn(),
  };

  return {
    client,
    jwks,
    verifyIdToken: vi.fn(),
    AlienSsoClient: vi.fn(function AlienSsoClient() {
      return client;
    }),
    JwksCache: vi.fn(function JwksCache() {
      return jwks;
    }),
  };
});

vi.mock('@alien-id/sso', () => ({
  AlienSsoClient: mocks.AlienSsoClient,
  JwksCache: mocks.JwksCache,
  verifyIdToken: mocks.verifyIdToken,
}));

import { createAlienAuth } from './alien.js';

const PROVIDER = 'provider_demo';
const SSO = 'https://sso.example.test';

let auth;

beforeEach(() => {
  for (const fn of Object.values(mocks.client)) {
    fn.mockReset();
  }
  mocks.jwks.get.mockReset();
  mocks.verifyIdToken.mockReset();
  mocks.AlienSsoClient.mockClear();
  mocks.JwksCache.mockClear();

  mocks.client.getIdToken.mockReturnValue(null);
  mocks.client.getAccessToken.mockReturnValue(null);
  mocks.client.exchangeToken.mockResolvedValue(undefined);
  mocks.client.verifyAuth.mockResolvedValue({ sub: 'alien-user-1' });
  mocks.client.logout.mockReturnValue(undefined);
  mocks.jwks.get.mockResolvedValue({ keys: [] });
  mocks.verifyIdToken.mockResolvedValue({
    payload: { sub: 'alien-user-1' },
  });

  auth = createAlienAuth({
    providerAddress: PROVIDER,
    ssoBaseUrl: SSO,
  });
});

describe('createAlienAuth', () => {
  it('configures the SDK and JWKS cache for the provider', () => {
    expect(mocks.AlienSsoClient).toHaveBeenCalledWith({
      ssoBaseUrl: SSO,
      providerAddress: PROVIDER,
    });
    expect(mocks.JwksCache).toHaveBeenCalledWith(`${SSO}/oauth/jwks`);
  });

  it('generates a normalized sign-in challenge', async () => {
    mocks.client.generateDeeplink.mockResolvedValue({
      deep_link: 'alien://authorize?request=1',
      polling_code: 'poll-1',
      expired_at: 1770000000,
    });

    await expect(auth.generate()).resolves.toEqual({
      deepLink: 'alien://authorize?request=1',
      pollingCode: 'poll-1',
      expiresAt: 1770000000,
    });
  });

  it('classifies a terminal polling error', async () => {
    const cause = new Error('Request failed');
    cause.response = { status: 409 };
    mocks.client.pollAuth.mockRejectedValue(cause);

    await expect(auth.poll('poll-1')).rejects.toMatchObject({
      name: 'AuthFlowError',
      code: 'poll-expired',
    });
  });

  it('exchanges and verifies the returned identity', async () => {
    mocks.client.getIdToken.mockReturnValue('id-token');
    mocks.client.verifyAuth.mockResolvedValue({ sub: 'alien-user-1' });

    const session = await auth.complete('authorization-code');

    expect(mocks.client.exchangeToken).toHaveBeenCalledWith(
      'authorization-code',
    );
    expect(mocks.verifyIdToken).toHaveBeenCalledWith('id-token', {
      jwks: { keys: [] },
      expectedIssuer: SSO,
      expectedAudience: PROVIDER,
    });
    expect(session).toEqual({
      subject: 'alien-user-1',
      claims: { sub: 'alien-user-1' },
    });
  });

  it('clears tokens when the verified ID token and userinfo disagree', async () => {
    mocks.client.getIdToken.mockReturnValue('id-token');
    mocks.client.verifyAuth.mockResolvedValue({ sub: 'other-user' });

    await expect(auth.complete('authorization-code')).rejects.toMatchObject({
      code: 'verification',
    });
    expect(mocks.client.logout).toHaveBeenCalled();
  });

  it('treats an unauthorized session as a verification failure', async () => {
    mocks.client.getAccessToken.mockReturnValue('access-token');
    const cause = new Error('Unauthorized');
    cause.response = { status: 401 };
    mocks.client.verifyAuth.mockRejectedValue(cause);

    await expect(auth.restore()).rejects.toMatchObject({
      code: 'verification',
    });
    expect(mocks.client.logout).toHaveBeenCalled();
  });

  it('keeps tokens for retry when the JWKS cannot be reached', async () => {
    mocks.client.getAccessToken.mockReturnValue('access-token');
    mocks.client.getIdToken.mockReturnValue('id-token');
    mocks.jwks.get.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(auth.restore()).rejects.toMatchObject({
      code: 'network',
    });
    expect(mocks.client.logout).not.toHaveBeenCalled();
  });

  it('does not treat an empty storage as a restored session', async () => {
    await expect(auth.restore()).resolves.toBeNull();
    expect(mocks.client.logout).toHaveBeenCalled();
  });
});
