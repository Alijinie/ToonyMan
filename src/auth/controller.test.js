import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthFlowError } from './errors.js';
import { AUTH_STATUS, createAuthController } from './controller.js';

const START_TIME = new Date('2026-01-01T00:00:00.000Z').getTime();

function expiryIn(seconds) {
  return Math.floor((Date.now() + seconds * 1000) / 1000);
}

function createAuth(overrides = {}) {
  return {
    restore: vi.fn().mockResolvedValue(null),
    generate: vi.fn().mockResolvedValue({
      deepLink: 'alien://authorize?request=demo',
      pollingCode: 'poll-1',
      expiresAt: expiryIn(600),
    }),
    poll: vi.fn().mockResolvedValue({ status: 'pending' }),
    complete: vi.fn().mockResolvedValue({ subject: 'alien-user-1' }),
    logout: vi.fn(),
    ...overrides,
  };
}

let controller = null;

function setup(overrides = {}, options = {}) {
  const auth = createAuth(overrides);
  const states = [];
  const onAuthenticated = vi.fn();
  const createQr = vi.fn().mockResolvedValue('data:image/png;base64,qr');

  controller = createAuthController({
    auth,
    createQr,
    onState: (state) => states.push(state),
    onAuthenticated,
    pollIntervalMs: 1000,
    maxPollIntervalMs: 8000,
    ...options,
  });

  return { auth, states, onAuthenticated, createQr };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START_TIME);
});

afterEach(() => {
  controller?.dispose();
  controller = null;
  vi.useRealTimers();
});

describe('auth controller initialization', () => {
  it('moves to ready when no saved session exists', async () => {
    const { auth, onAuthenticated } = setup();

    await controller.initialize();

    expect(auth.restore).toHaveBeenCalledTimes(1);
    expect(controller.getState().status).toBe(AUTH_STATUS.READY);
    expect(controller.getState().subject).toBeNull();
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it('restores and verifies a saved session', async () => {
    const { onAuthenticated } = setup({
      restore: vi.fn().mockResolvedValue({ subject: 'alien-user-1' }),
    });

    await controller.initialize();

    expect(controller.getState().status).toBe(AUTH_STATUS.AUTHENTICATED);
    expect(controller.getState().subject).toBe('alien-user-1');
    expect(onAuthenticated).toHaveBeenCalledWith({ subject: 'alien-user-1' });
  });

  it('reports a retryable restore failure', async () => {
    setup({
      restore: vi
        .fn()
        .mockRejectedValue(new AuthFlowError('network', 'Offline')),
    });

    await controller.initialize();

    expect(controller.getState().status).toBe(AUTH_STATUS.RESTORE_ERROR);
    expect(controller.getState().error?.action).toBe('retry-session');
  });
});

describe('auth controller sign-in', () => {
  it('creates a QR request and waits for approval', async () => {
    const { auth, createQr } = setup();

    await controller.startSignIn();

    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(auth.generate).toHaveBeenCalledTimes(1);
    expect(createQr).toHaveBeenCalledWith('alien://authorize?request=demo');
    expect(controller.getState()).toMatchObject({
      status: AUTH_STATUS.WAITING,
      deepLink: 'alien://authorize?request=demo',
      qrDataUrl: 'data:image/png;base64,qr',
      connectionIssue: false,
    });
  });

  it('exchanges an approval and authenticates the verified subject', async () => {
    const { auth, onAuthenticated } = setup();
    await controller.startSignIn();

    auth.poll.mockResolvedValue({
      status: 'authorized',
      authorizationCode: 'code-1',
    });
    auth.complete.mockResolvedValue({ subject: 'verified-alien' });

    await vi.advanceTimersByTimeAsync(1000);
    await flush();

    expect(auth.poll).toHaveBeenCalledWith('poll-1');
    expect(auth.complete).toHaveBeenCalledWith('code-1');
    expect(controller.getState()).toMatchObject({
      status: AUTH_STATUS.AUTHENTICATED,
      subject: 'verified-alien',
    });
    expect(onAuthenticated).toHaveBeenCalledWith({ subject: 'verified-alien' });
  });

  it('handles a rejected request', async () => {
    const { auth } = setup();
    await controller.startSignIn();
    auth.poll.mockResolvedValue({ status: 'rejected' });

    await vi.advanceTimersByTimeAsync(1000);
    await flush();

    expect(controller.getState().status).toBe(AUTH_STATUS.REJECTED);
    expect(controller.getState().error?.action).toBe('start');
    expect(auth.logout).toHaveBeenCalled();
  });

  it('expires a request and stops polling', async () => {
    const { auth } = setup({
      generate: vi.fn().mockResolvedValue({
        deepLink: 'alien://authorize?short',
        pollingCode: 'poll-short',
        expiresAt: expiryIn(2),
      }),
    });
    await controller.startSignIn();

    await vi.advanceTimersByTimeAsync(2000);
    await flush();

    expect(controller.getState().status).toBe(AUTH_STATUS.EXPIRED);
    expect(auth.logout).toHaveBeenCalled();

    const pollCount = auth.poll.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(auth.poll).toHaveBeenCalledTimes(pollCount);
  });

  it('keeps waiting through transient poll failures and clears the warning', async () => {
    const { auth } = setup();
    await controller.startSignIn();

    auth.poll.mockRejectedValueOnce(new AuthFlowError('network', 'Offline'));
    await vi.advanceTimersByTimeAsync(1000);
    await flush();

    expect(controller.getState().status).toBe(AUTH_STATUS.WAITING);
    expect(controller.getState().connectionIssue).toBe(true);

    auth.poll.mockResolvedValue({ status: 'pending' });
    await vi.advanceTimersByTimeAsync(2000);
    await flush();

    expect(controller.getState().connectionIssue).toBe(false);
  });

  it('fails permanently on a terminal poll error', async () => {
    const { auth } = setup();
    await controller.startSignIn();

    auth.poll.mockRejectedValue(
      new AuthFlowError('poll-failed', 'Bad response'),
    );
    await vi.advanceTimersByTimeAsync(1000);
    await flush();

    expect(controller.getState().status).toBe(AUTH_STATUS.ERROR);
    expect(controller.getState().error?.action).toBe('start');
    expect(auth.logout).toHaveBeenCalled();
  });

  it('retries a post-approval network failure without discarding the session', async () => {
    const { auth } = setup();
    await controller.startSignIn();
    auth.logout.mockClear();

    auth.poll.mockResolvedValue({
      status: 'authorized',
      authorizationCode: 'code-1',
    });
    auth.complete.mockRejectedValue(new AuthFlowError('network', 'Offline'));

    await vi.advanceTimersByTimeAsync(1000);
    await flush();

    expect(controller.getState().status).toBe(AUTH_STATUS.ERROR);
    expect(controller.getState().error?.action).toBe('retry-session');
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('rejects an approval whose identity cannot be verified', async () => {
    const { auth } = setup();
    await controller.startSignIn();
    auth.logout.mockClear();

    auth.poll.mockResolvedValue({
      status: 'authorized',
      authorizationCode: 'code-1',
    });
    auth.complete.mockRejectedValue(
      new AuthFlowError('verification', 'Bad token'),
    );

    await vi.advanceTimersByTimeAsync(1000);
    await flush();

    expect(controller.getState().status).toBe(AUTH_STATUS.ERROR);
    expect(controller.getState().step).toBe('verify');
    expect(controller.getState().error?.action).toBe('start');
    expect(auth.logout).toHaveBeenCalled();
  });

  it('reports a failure to generate the request', async () => {
    setup({
      generate: vi
        .fn()
        .mockRejectedValue(new AuthFlowError('generate', 'No request')),
    });

    await controller.startSignIn();

    expect(controller.getState().status).toBe(AUTH_STATUS.ERROR);
    expect(controller.getState().step).toBe('challenge');
    expect(controller.getState().error?.action).toBe('start');
  });

  it('reports a failure to render the QR code', async () => {
    const { auth } = setup({}, {
      createQr: vi.fn().mockRejectedValue(new Error('QR renderer failed')),
    });

    await controller.startSignIn();

    expect(controller.getState().status).toBe(AUTH_STATUS.ERROR);
    expect(controller.getState().step).toBe('challenge');
    expect(auth.logout).toHaveBeenCalled();
  });
});

describe('auth controller session lifecycle', () => {
  it('retries session restoration from a restore error', async () => {
    const restore = vi
      .fn()
      .mockRejectedValueOnce(new AuthFlowError('network', 'Offline'))
      .mockResolvedValueOnce(null);
    setup({ restore });

    await controller.initialize();
    expect(controller.getState().status).toBe(AUTH_STATUS.RESTORE_ERROR);

    controller.handlePrimary();
    await flush();
    await flush();

    expect(restore).toHaveBeenCalledTimes(2);
    expect(controller.getState().status).toBe(AUTH_STATUS.READY);
  });

  it('signs out cleanly and becomes ready for a new request', async () => {
    setup({
      restore: vi.fn().mockResolvedValue({ subject: 'alien-user-1' }),
    });
    await controller.initialize();

    controller.signOut();

    expect(controller.getState()).toMatchObject({
      status: AUTH_STATUS.READY,
      subject: null,
      deepLink: '',
      qrDataUrl: '',
    });
  });

  it('does not emit after disposal', async () => {
    const { states } = setup();
    const before = states.length;

    controller.dispose();
    await controller.initialize();

    expect(states).toHaveLength(before);
  });
});
