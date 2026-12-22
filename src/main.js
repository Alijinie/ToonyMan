import './styles.css';
import { createAlienAuth } from './auth/alien.js';
import { readAuthConfig } from './auth/config.js';
import { createAuthController } from './auth/controller.js';
import { createQrDataUrl } from './auth/qr.js';
import { createGame } from './game/game.js';
import { createGate } from './ui/gate.js';

const config = readAuthConfig();
const shell = document.querySelector('#game-shell');
const accountSubject = document.querySelector('#account-subject');
const signOutButton = document.querySelector('#sign-out-button');
const game = createGame();

let authenticated = false;
let preparePromise = null;
let authEpoch = 0;
let controller = null;

function formatSubject(subject) {
  if (!subject) return 'Alien member';
  if (subject.length <= 22) return subject;
  return `${subject.slice(0, 10)}…${subject.slice(-8)}`;
}

function ensureGamePrepared() {
  if (!preparePromise) {
    preparePromise = game.prepare().catch((error) => {
      preparePromise = null;
      throw error;
    });
  }
  return preparePromise;
}

function setAccount(subject) {
  accountSubject.textContent = formatSubject(subject);

  if (subject) {
    accountSubject.title = subject;
  } else {
    accountSubject.removeAttribute('title');
  }
}

function clearAccount() {
  accountSubject.textContent = '';
  accountSubject.removeAttribute('title');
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

async function handleAuthenticated(session) {
  if (authenticated) return;

  const epoch = ++authEpoch;
  authenticated = true;
  game.stop();

  try {
    await ensureGamePrepared();
    if (epoch !== authEpoch) return;

    setAccount(session.subject);
    game.setPlayerSubject(session.subject);
    shell.hidden = false;
    gate.close();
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
  authEpoch += 1;
  authenticated = false;
  game.stop();
  game.setPlayerSubject('guest');
  shell.hidden = true;
  clearAccount();
  gate.open();
  controller.signOut();
}

const auth = createAlienAuth(config);

controller = createAuthController({
  auth,
  createQr: createQrDataUrl,
  onState: (state) => gate.render(state),
  onAuthenticated: handleAuthenticated,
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
