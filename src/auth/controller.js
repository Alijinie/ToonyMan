export const AUTH_STATUS = Object.freeze({
  IDLE: 'idle',
  CHECKING: 'checking',
  READY: 'ready',
  GENERATING: 'generating',
  WAITING: 'waiting',
  EXCHANGING: 'exchanging',
  VERIFYING: 'verifying',
  AUTHENTICATED: 'authenticated',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  ERROR: 'error',
  RESTORE_ERROR: 'restore-error',
});

const DEFAULT_EXPIRY_MS = 10 * 60 * 1000;

function initialState() {
  return {
    status: AUTH_STATUS.IDLE,
    step: null,
    error: null,
    deepLink: '',
    qrDataUrl: '',
    expiresAt: 0,
    subject: null,
    connectionIssue: false,
  };
}

function failure(title, message, action, code) {
  return { title, message, action, code };
}

function toExpiryMs(value, currentTime) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return currentTime + DEFAULT_EXPIRY_MS;
  }
  const milliseconds = numeric > 1e12 ? numeric : numeric * 1000;
  return Math.max(milliseconds, currentTime);
}

function restoreFailure(error) {
  if (error?.code === 'network') {
    return failure(
      'Alien is out of reach',
      'Your saved session could not be checked right now. Retry, or sign in again.',
      'retry-session',
      error.code,
    );
  }

  return failure(
    'Your saved session could not be verified',
    'Sign in again to continue to Toon Man.',
    'start',
    error?.code ?? 'restore',
  );
}

function startFailure(error) {
  return failure(
    'Could not start sign-in',
    error?.message ??
      'We could not create a secure Alien request. Check your connection and try again.',
    'start',
    error?.code ?? 'generate',
  );
}

function pollFailure(error) {
  return failure(
    'Could not confirm this sign-in',
    error?.message ??
      'Alien returned an unexpected response. Create a fresh sign-in request to continue.',
    'start',
    error?.code ?? 'poll-failed',
  );
}

function completeFailure(error) {
  if (error?.code === 'network') {
    return failure(
      'Approval received, but Alien is out of reach',
      'Your approval may already be saved. Retry the identity check, or start a fresh sign-in.',
      'retry-session',
      error.code,
    );
  }

  if (error?.code === 'exchange') {
    return failure(
      'Could not exchange the approval',
      'The one-time code could not be redeemed. Generate a new QR code and try again.',
      'start',
      error.code,
    );
  }

  return failure(
    'The identity check failed',
    error?.message ??
      'The session returned by Alien could not be verified. Sign in again.',
    'start',
    error?.code ?? 'verification',
  );
}

export function createAuthController({
  auth,
  createQr,
  onState = () => {},
  onAuthenticated = () => {},
  pollIntervalMs = 2000,
  maxPollIntervalMs = 10000,
}) {
  let state = initialState();
  let attempt = 0;
  let pollTimer = null;
  let expiryTimer = null;
  let pollingCode = null;
  let pollFailures = 0;
  let disposed = false;

  function emit(patch) {
    if (disposed) return;
    state = { ...state, ...patch };
    onState({ ...state });
  }

  function clearTimers() {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (expiryTimer !== null) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
  }

  function beginAttempt() {
    clearTimers();
    attempt += 1;
    pollingCode = null;
    pollFailures = 0;
    return attempt;
  }

  function expire(run) {
    if (run !== attempt) return;
    clearTimers();
    auth.logout();
    emit({
      status: AUTH_STATUS.EXPIRED,
      step: 'approval',
      error: failure(
        'That sign-in request expired',
        'QR codes are single-use. Create a fresh one and approve it in the Alien app.',
        'start',
        'expired',
      ),
      deepLink: '',
      qrDataUrl: '',
      expiresAt: 0,
      connectionIssue: false,
    });
  }

  function reject(run) {
    if (run !== attempt) return;
    clearTimers();
    auth.logout();
    emit({
      status: AUTH_STATUS.REJECTED,
      step: 'approval',
      error: failure(
        'Sign-in declined',
        'The request was not approved in the Alien app. You can try again whenever you are ready.',
        'start',
        'rejected',
      ),
      deepLink: '',
      qrDataUrl: '',
      expiresAt: 0,
      connectionIssue: false,
    });
  }

  function failPoll(run, error) {
    if (run !== attempt) return;
    clearTimers();
    auth.logout();
    emit({
      status: AUTH_STATUS.ERROR,
      step: 'approval',
      error: pollFailure(error),
      deepLink: '',
      qrDataUrl: '',
      expiresAt: 0,
      connectionIssue: false,
    });
  }

  function schedulePoll(run) {
    if (run !== attempt) return;
    if (Date.now() >= state.expiresAt) {
      expire(run);
      return;
    }

    const delay =
      pollFailures === 0
        ? pollIntervalMs
        : Math.min(
            pollIntervalMs * 2 ** pollFailures,
            maxPollIntervalMs,
          );

    pollTimer = setTimeout(() => {
      pollTimer = null;
      void pollOnce(run);
    }, delay);
  }

  async function completeSignIn(run, authorizationCode) {
    clearTimers();
    pollingCode = null;
    emit({
      status: AUTH_STATUS.EXCHANGING,
      step: 'exchange',
      deepLink: '',
      qrDataUrl: '',
      expiresAt: 0,
      connectionIssue: false,
    });

    try {
      const session = await auth.complete(authorizationCode);
      if (run !== attempt) return;
      if (!session?.subject) {
        throw new Error('Missing verified subject');
      }

      emit({
        status: AUTH_STATUS.AUTHENTICATED,
        step: 'verify',
        subject: session.subject,
        error: null,
        deepLink: '',
        qrDataUrl: '',
        expiresAt: 0,
        connectionIssue: false,
      });

      onAuthenticated(session);
    } catch (error) {
      if (run !== attempt) return;
      if (error?.code !== 'network') {
        auth.logout();
      }
      emit({
        status: AUTH_STATUS.ERROR,
        step: error?.code === 'exchange' ? 'exchange' : 'verify',
        error: completeFailure(error),
        connectionIssue: false,
      });
    }
  }

  async function pollOnce(run) {
    if (run !== attempt || !pollingCode) return;

    try {
      const response = await auth.poll(pollingCode);
      if (run !== attempt || state.status !== AUTH_STATUS.WAITING) return;

      if (Date.now() >= state.expiresAt) {
        expire(run);
        return;
      }

      if (response.status === 'authorized') {
        if (!response.authorizationCode) {
          failPoll(
            run,
            new Error('Alien approved the request without an authorization code.'),
          );
          return;
        }
        await completeSignIn(run, response.authorizationCode);
        return;
      }

      if (response.status === 'rejected') {
        reject(run);
        return;
      }

      if (response.status === 'expired') {
        expire(run);
        return;
      }

      if (response.status !== 'pending') {
        failPoll(run, new Error('Alien returned an unknown sign-in status.'));
        return;
      }

      pollFailures = 0;
      if (state.connectionIssue) {
        emit({ connectionIssue: false });
      }
      schedulePoll(run);
    } catch (error) {
      if (run !== attempt) return;

      if (error?.code === 'poll-expired') {
        expire(run);
        return;
      }

      if (error?.code === 'poll-failed') {
        failPoll(run, error);
        return;
      }

      pollFailures += 1;
      if (!state.connectionIssue) {
        emit({ connectionIssue: true });
      }
      schedulePoll(run);
    }
  }

  function scheduleExpiry(run) {
    const delay = Math.max(0, state.expiresAt - Date.now());
    expiryTimer = setTimeout(() => {
      expiryTimer = null;
      if (run !== attempt) return;
      if (
        state.status === AUTH_STATUS.WAITING ||
        state.status === AUTH_STATUS.GENERATING
      ) {
        expire(run);
      }
    }, delay);
  }

  async function initialize() {
    const run = beginAttempt();
    emit({
      status: AUTH_STATUS.CHECKING,
      step: null,
      error: null,
      deepLink: '',
      qrDataUrl: '',
      expiresAt: 0,
      subject: null,
      connectionIssue: false,
    });

    try {
      const session = await auth.restore();
      if (run !== attempt) return;

      if (session?.subject) {
        emit({
          status: AUTH_STATUS.AUTHENTICATED,
          step: 'verify',
          subject: session.subject,
          error: null,
        });
        onAuthenticated(session);
        return;
      }

      emit({
        status: AUTH_STATUS.READY,
        step: 'challenge',
        error: null,
      });
    } catch (error) {
      if (run !== attempt) return;
      emit({
        status: AUTH_STATUS.RESTORE_ERROR,
        step: null,
        error: restoreFailure(error),
        connectionIssue: false,
      });
    }
  }

  async function startSignIn() {
    const run = beginAttempt();
    auth.logout();
    emit({
      status: AUTH_STATUS.GENERATING,
      step: 'challenge',
      error: null,
      deepLink: '',
      qrDataUrl: '',
      expiresAt: 0,
      subject: null,
      connectionIssue: false,
    });

    try {
      const challenge = await auth.generate();
      if (run !== attempt) return;

      if (!challenge?.deepLink || !challenge?.pollingCode) {
        throw new Error('Alien returned an incomplete sign-in request.');
      }

      const qrDataUrl = await createQr(challenge.deepLink);
      if (run !== attempt) return;

      pollingCode = challenge.pollingCode;
      const expiresAt = toExpiryMs(challenge.expiresAt, Date.now());
      emit({
        status: AUTH_STATUS.WAITING,
        step: 'approval',
        deepLink: challenge.deepLink,
        qrDataUrl,
        expiresAt,
        error: null,
      });

      scheduleExpiry(run);
      schedulePoll(run);
    } catch (error) {
      if (run !== attempt) return;
      clearTimers();
      auth.logout();
      emit({
        status: AUTH_STATUS.ERROR,
        step: 'challenge',
        error: startFailure(error),
        deepLink: '',
        qrDataUrl: '',
        expiresAt: 0,
      });
    }
  }

  function handlePrimary() {
    if (state.status === AUTH_STATUS.RESTORE_ERROR) {
      if (state.error?.action === 'retry-session') {
        void initialize();
      } else {
        void startSignIn();
      }
      return;
    }

    if (
      state.status === AUTH_STATUS.ERROR &&
      state.error?.action === 'retry-session'
    ) {
      void initialize();
      return;
    }

    if (
      state.status === AUTH_STATUS.READY ||
      state.status === AUTH_STATUS.REJECTED ||
      state.status === AUTH_STATUS.EXPIRED ||
      state.status === AUTH_STATUS.ERROR ||
      state.status === AUTH_STATUS.WAITING
    ) {
      void startSignIn();
    }
  }

  function signOut() {
    beginAttempt();
    auth.logout();
    emit({
      ...initialState(),
      status: AUTH_STATUS.READY,
      step: 'challenge',
    });
  }

  function dispose() {
    beginAttempt();
    disposed = true;
  }

  return {
    initialize,
    startSignIn,
    handlePrimary,
    signOut,
    dispose,
    getState: () => ({ ...state }),
  };
}
