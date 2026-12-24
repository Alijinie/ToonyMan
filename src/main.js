import './styles.css';
import { createApiClient } from './api/client.js';
import { createAlienAuth } from './auth/alien.js';
import { readAppConfig } from './auth/config.js';
import { createAuthController } from './auth/controller.js';
import {
  applySafeAreaInsets,
  detectMiniAppSession,
  signalMiniAppReady,
} from './auth/miniapp.js';
import { createQrDataUrl } from './auth/qr.js';
import { createGame } from './game/game.js';
import { createArenaUI } from './ui/arena.js';
import { createGate } from './ui/gate.js';

const appConfig = readAppConfig();
const config = appConfig.sso;
const shell = document.querySelector('#game-shell');
const accountPrefix = document.querySelector('#account-prefix');
const accountSubject = document.querySelector('#account-subject');
const signOutButton = document.querySelector('#sign-out-button');

let miniAppContext = null;
let authenticated = false;
let preparePromise = null;
let authEpoch = 0;
let controller = null;
let auth = null;
let arena = null;

function formatSubject(subject) {
  if (!subject) return 'Alien member';
  if (subject.length <= 22) return subject;
  return `${subject.slice(0, 10)}…${subject.slice(-8)}`;
}

function getActiveToken() {
  if (miniAppContext?.authToken) return miniAppContext.authToken;
  return auth?.getAccessToken?.() ?? null;
}

const api = createApiClient({
  baseUrl: appConfig.apiBaseUrl,
  getToken: getActiveToken,
});

const game = createGame({
  onRunFinished: async ({ stakedRun, summary, inputLog }) => {
    if (!stakedRun) {
      arena?.setGameOverStatus('');
      return;
    }

    arena?.setGameOverStatus('Verifying replay with Alien Arena…');
    try {
      const result = await api.finishRun({
        runId: stakedRun.runId,
        inputLog,
        claimedSummary: summary,
      });
      const settlementNote = result.settlement?.settled
        ? ' Pool settled (5% fee deducted from gross pot).'
        : ' Waiting for other players / pool close.';
      arena?.setGameOverStatus(
        `Verified score: ${result.verifiedScore}.${settlementNote}`,
      );
      void arena?.syncBalanceQuietly();
    } catch (error) {
      arena?.setGameOverStatus(
        error?.message ?? 'Could not verify staked run. Please open Pools to check status.',
      );
    }
  },
  onStakedRetryRequest: () => {
    arena?.open();
  },
});

arena = createArenaUI({
  api,
  miniAppDeepLink: appConfig.miniAppDeepLink,
  getMiniAppContext: () => miniAppContext,
  onStartStakedRun: (started) => {
    game.startStakedRun(started);
  },
});

function ensureGamePrepared() {
  if (!preparePromise) {
    preparePromise = game.prepare().catch((error) => {
      preparePromise = null;
      throw error;
    });
  }
  return preparePromise;
}

function setAccount(subject, mode = 'sso') {
  if (accountPrefix) {
    accountPrefix.textContent =
      mode === 'miniapp' ? 'Alien Mini App' : 'Signed in as';
  }
  accountSubject.textContent = formatSubject(subject);

  if (subject) {
    accountSubject.title = subject;
  } else {
    accountSubject.removeAttribute('title');
  }

  if (signOutButton) {
    signOutButton.hidden = mode === 'miniapp';
  }
}

function clearAccount() {
  accountSubject.textContent = '';
  accountSubject.removeAttribute('title');
  if (signOutButton) signOutButton.hidden = false;
}

const gate = createGate({
  onClose: () => {
    if (!authenticated) return;

    try {
      game.start();
    } catch (error) {
      gate.open();
      gate.presentFatalError(
        'The rooftop could not start',
        error?.message ??
          'The game canvas could not start. Reload the page to try again.',
      );
    }
  },
});

async function handleAuthenticated(session, mode = 'sso') {
  if (authenticated) return;

  const epoch = ++authEpoch;
  authenticated = true;
  game.stop();

  try {
    await ensureGamePrepared();
    if (epoch !== authEpoch) return;

    setAccount(session.subject, mode);
    game.setPlayerSubject(session.subject);
    shell.hidden = false;
    gate.close();
    void arena.syncBalanceQuietly();

    if (mode === 'miniapp') {
      signalMiniAppReady(miniAppContext?.contractVersion);
      if (miniAppContext?.startParam === 'deposit') {
        arena.open();
      }
    }
  } catch (error) {
    if (epoch !== authEpoch) return;
    gate.presentFatalError(
      'The rooftop failed to load',
      error?.message ??
        'The game assets could not be loaded. Check your connection and reload the page.',
    );
  }
}

function handleSignOut() {
  if (miniAppContext) return;
  authEpoch += 1;
  authenticated = false;
  game.stop();
  game.setPlayerSubject('guest');
  shell.hidden = true;
  clearAccount();
  gate.open();
  controller.signOut();
}

async function bootMiniApp(session) {
  miniAppContext = session;
  applySafeAreaInsets(session.safeAreaInsets);

  let verifiedSubject = session.unverifiedSubject;
  if (api.enabled && session.authToken) {
    try {
      const me = await api.getMe();
      if (me?.subject) {
        verifiedSubject = me.subject;
      }
    } catch {
      // Keep playing Free mode seamlessly if API is temporarily unreachable;
      // Arena actions still require a valid backend-verified JWT.
    }
  }

  await handleAuthenticated(
    { subject: verifiedSubject || 'alien-miniapp-player' },
    'miniapp',
  );
}

// Method 1: Running inside the Alien App Mini App WebView (skip QR auth completely)
const detectedMiniApp = detectMiniAppSession();

if (detectedMiniApp) {
  void bootMiniApp(detectedMiniApp);
  void ensureGamePrepared().catch(() => {});
} else {
  // Method 2: Standard web browser — preserve existing Alien QR / SSO flow
  auth = createAlienAuth(config);

  controller = createAuthController({
    auth,
    createQr: createQrDataUrl,
    onState: (state) => gate.render(state),
    onAuthenticated: (session) => handleAuthenticated(session, 'sso'),
  });

  gate.setController(controller);
  gate.open();
  signOutButton.addEventListener('click', () => {
    void handleSignOut();
  });

  if (config.configured) {
    void controller.initialize();
  } else {
    gate.render(controller.getState());
  }

  void ensureGamePrepared().catch(() => {});
}
