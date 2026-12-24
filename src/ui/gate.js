import { AUTH_STATUS } from '../auth/controller.js';
import { readAuthConfig } from '../auth/config.js';

const STEP_INDEX = {
  provider: 0,
  challenge: 1,
  approval: 2,
  exchange: 3,
  verify: 4,
};

const STATUS_STEP_INDEX = {
  [AUTH_STATUS.IDLE]: -1,
  [AUTH_STATUS.CHECKING]: -1,
  [AUTH_STATUS.READY]: -1,
  [AUTH_STATUS.GENERATING]: STEP_INDEX.challenge,
  [AUTH_STATUS.WAITING]: STEP_INDEX.approval,
  [AUTH_STATUS.EXCHANGING]: STEP_INDEX.exchange,
  [AUTH_STATUS.VERIFYING]: STEP_INDEX.verify,
  [AUTH_STATUS.AUTHENTICATED]: STEP_INDEX.verify,
  [AUTH_STATUS.REJECTED]: STEP_INDEX.approval,
  [AUTH_STATUS.EXPIRED]: STEP_INDEX.approval,
  [AUTH_STATUS.ERROR]: STEP_INDEX.verify,
  [AUTH_STATUS.RESTORE_ERROR]: -1,
};

const FAILURE_STATUSES = new Set([
  AUTH_STATUS.REJECTED,
  AUTH_STATUS.EXPIRED,
  AUTH_STATUS.ERROR,
  AUTH_STATUS.RESTORE_ERROR,
]);

const STATUS_VIEWS = {
  [AUTH_STATUS.IDLE]: {
    title: 'Preparing your sign-in',
    message: 'Checking for an existing Alien session in this browser.',
    progress: true,
  },
  [AUTH_STATUS.CHECKING]: {
    title: 'Checking this browser',
    message: 'Looking for an Alien session you already approved.',
    progress: true,
  },
  [AUTH_STATUS.READY]: {
    title: 'Ready when you are',
    message:
      'Start sign-in, then scan the QR code with the Alien app and approve Toon Man.',
    progress: false,
  },
  [AUTH_STATUS.GENERATING]: {
    title: 'Creating a secure request',
    message:
      'Generating a one-time PKCE request and a fresh QR code. This only takes a moment.',
    progress: true,
  },
  [AUTH_STATUS.WAITING]: {
    title: 'Approve in the Alien app',
    message:
      'Scan the QR code or open the link on your phone, then approve Toon Man. This page updates automatically.',
    progress: false,
  },
  [AUTH_STATUS.EXCHANGING]: {
    title: 'Approval received',
    message:
      'Exchanging the one-time authorization code for a private session.',
    progress: true,
  },
  [AUTH_STATUS.VERIFYING]: {
    title: 'Verifying your Alien ID',
    message:
      'Checking the token signature, issuer, audience, and verified profile.',
    progress: true,
  },
  [AUTH_STATUS.AUTHENTICATED]: {
    title: "You're in",
    message: 'Your Alien identity is verified. Loading the rooftop.',
    progress: true,
  },
};

const PRIMARY_LABEL = {
  [AUTH_STATUS.IDLE]: 'Preparing…',
  [AUTH_STATUS.CHECKING]: 'Checking session…',
  [AUTH_STATUS.READY]: 'Sign in with Alien',
  [AUTH_STATUS.GENERATING]: 'Creating request…',
  [AUTH_STATUS.EXCHANGING]: 'Exchanging code…',
  [AUTH_STATUS.VERIFYING]: 'Verifying ID…',
};

function formatCountdown(milliseconds) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function safeOpenUrl(value) {
  if (!value) return '';

  try {
    const url = new URL(value);
    const unsafeProtocols = [
      'javascript:',
      'data:',
      'vbscript:',
      'blob:',
      'file:',
    ];
    return unsafeProtocols.includes(url.protocol) ? '' : url.href;
  } catch {
    return '';
  }
}

function primaryLabelFor(state) {
  if (!FAILURE_STATUSES.has(state.status)) {
    return PRIMARY_LABEL[state.status] ?? 'Sign in with Alien';
  }

  if (state.error?.action === 'retry-session') {
    return 'Retry connection';
  }

  if (state.status === AUTH_STATUS.REJECTED) {
    return 'Try again';
  }

  if (state.status === AUTH_STATUS.EXPIRED) {
    return 'Get a new QR code';
  }

  return 'Start a new sign-in';
}

export function createGate({ onClose = () => {} } = {}) {
  const config = readAuthConfig();
  const dialog = document.querySelector('#auth-gate');
  const statePanel = document.querySelector('#auth-state');
  const stateTitle = document.querySelector('#auth-state-title');
  const stateMessage = document.querySelector('#auth-state-message');
  const progress = document.querySelector('#auth-progress');
  const connection = document.querySelector('#auth-connection');
  const primary = document.querySelector('#auth-primary');
  const alternate = document.querySelector('#auth-alt-action');
  const actions = document.querySelector('.auth-actions');
  const qrPanel = document.querySelector('#auth-qr');
  const qrImage = document.querySelector('#auth-qr-image');
  const openLink = document.querySelector('#auth-open-link');
  const copyLink = document.querySelector('#auth-copy-link');
  const deepLinkInput = document.querySelector('#auth-deep-link');
  const expiry = document.querySelector('#auth-expiry');
  const announcer = document.querySelector('#auth-announcer');
  const alert = document.querySelector('#auth-alert');
  const setup = document.querySelector('#auth-setup');
  const originValue = document.querySelector('#auth-origin-value');
  const copyOrigin = document.querySelector('#auth-copy-origin');
  const stepItems = Array.from(document.querySelectorAll('#auth-steps li'));

  let currentState = null;
  let controller = null;
  let expiryTimer = null;
  let expiryTarget = 0;
  let allowClose = false;
  let lastStatus = null;
  let lastAlert = '';
  let lastAnnouncement = '';
  let fatalMode = false;
  const labelTimers = new WeakMap();

  function announce(message) {
    if (!announcer) return;

    let text = message;
    if (text === lastAnnouncement) text += '\u00a0';
    lastAnnouncement = text;
    announcer.textContent = text;
  }

  function showAlert(message) {
    if (!alert || message === lastAlert) return;
    lastAlert = message;
    alert.textContent = message;
  }

  function stopExpiryTimer() {
    if (expiryTimer !== null) {
      clearInterval(expiryTimer);
      expiryTimer = null;
    }
  }

  function renderExpiry(expiresAt) {
    if (!expiry) return;
    if (!expiresAt) {
      expiry.textContent = '0:00';
      return;
    }
    expiry.textContent = formatCountdown(expiresAt - Date.now());
  }

  function syncExpiry(state) {
    const shouldRun =
      state.status === AUTH_STATUS.WAITING && Boolean(state.expiresAt);

    if (!shouldRun) {
      stopExpiryTimer();
      expiryTarget = 0;
      return;
    }

    if (expiryTimer !== null && expiryTarget === state.expiresAt) return;

    stopExpiryTimer();
    expiryTarget = state.expiresAt;
    renderExpiry(state.expiresAt);
    expiryTimer = setInterval(() => {
      renderExpiry(expiryTarget);
    }, 500);
  }

  function setStep(item, stepState) {
    item.dataset.state = stepState;
    const label = item.querySelector('.auth-step__state');
    if (!label) return;

    const labels = {
      done: 'Completed',
      current: 'Current step',
      error: 'Needs attention',
      pending: 'Pending',
    };

    label.textContent = labels[stepState];
    if (stepState === 'current') {
      item.setAttribute('aria-current', 'step');
    } else {
      item.removeAttribute('aria-current');
    }
  }

  function renderSteps(state) {
    if (!stepItems.length) return;

    if (!config.configured) {
      stepItems.forEach((item, index) => {
        setStep(item, index === STEP_INDEX.provider ? 'current' : 'pending');
      });
      return;
    }

    if (state.status === AUTH_STATUS.AUTHENTICATED) {
      stepItems.forEach((item) => setStep(item, 'done'));
      return;
    }

    if (FAILURE_STATUSES.has(state.status)) {
      const errorIndex = STEP_INDEX[state.step] ?? -1;

      stepItems.forEach((item, index) => {
        if (index < errorIndex) {
          setStep(item, 'done');
        } else if (index === errorIndex) {
          setStep(item, 'error');
        } else if (index === STEP_INDEX.provider && errorIndex < 0) {
          setStep(item, 'done');
        } else {
          setStep(item, 'pending');
        }
      });
      return;
    }

    const currentIndex = STATUS_STEP_INDEX[state.status] ?? -1;

    stepItems.forEach((item, index) => {
      if (currentIndex < 0) {
        setStep(item, index === STEP_INDEX.provider ? 'done' : 'pending');
      } else if (index < currentIndex) {
        setStep(item, 'done');
      } else if (index === currentIndex) {
        setStep(item, 'current');
      } else {
        setStep(item, 'pending');
      }
    });
  }

  function renderStatePanel(state) {
    const failure = FAILURE_STATUSES.has(state.status);
    const view = STATUS_VIEWS[state.status] ?? STATUS_VIEWS[AUTH_STATUS.READY];
    const title = failure ? state.error?.title ?? 'Sign-in interrupted' : view.title;
    const message =
      failure
        ? state.error?.message ?? 'Alien could not complete this sign-in.'
        : view.message;

    stateTitle.textContent = title;
    stateMessage.textContent = message;
    statePanel.dataset.status = state.status;

    const showSetup = !config.configured;
    setup.hidden = !showSetup;
    statePanel.hidden = showSetup;

    if (showSetup) {
      progress.hidden = true;
      qrPanel.hidden = true;
      actions.hidden = true;
      stopExpiryTimer();

      if (
        dialog.open &&
        !setup.contains(document.activeElement)
      ) {
        setup.focus({ preventScroll: true });
      }
      return;
    }

    progress.hidden = !view.progress;
    connection.hidden =
      !state.connectionIssue || state.status !== AUTH_STATUS.WAITING;

    const openUrl = safeOpenUrl(state.deepLink);
    const showQr =
      state.status === AUTH_STATUS.WAITING &&
      Boolean(openUrl) &&
      Boolean(state.qrDataUrl);

    qrPanel.hidden = !showQr;

    if (showQr) {
      if (qrImage.getAttribute('src') !== state.qrDataUrl) {
        qrImage.src = state.qrDataUrl;
      }
      openLink.href = openUrl;
      openLink.hidden = false;
      deepLinkInput.value = openUrl;
      renderExpiry(state.expiresAt);
    } else {
      qrImage.removeAttribute('src');
      openLink.removeAttribute('href');
      openLink.hidden = true;
      deepLinkInput.value = '';
    }

    const primaryHidden =
      state.status === AUTH_STATUS.WAITING ||
      state.status === AUTH_STATUS.AUTHENTICATED;
    const primaryEnabled =
      state.status === AUTH_STATUS.READY || failure;

    primary.hidden = primaryHidden;
    primary.disabled = primaryHidden || !primaryEnabled;
    primary.textContent = primaryLabelFor(state);

    const alternateVisible =
      state.status === AUTH_STATUS.WAITING ||
      (failure && state.error?.action === 'retry-session');

    alternate.hidden = !alternateVisible;
    alternate.disabled = !alternateVisible;
    alternate.textContent =
      state.status === AUTH_STATUS.WAITING ? 'Start over' : 'Sign in instead';

    actions.hidden = primary.hidden && alternate.hidden;

    if (failure) {
      showAlert(message);
      if (lastStatus !== state.status && dialog.open) {
        primary.focus();
      }
    } else {
      lastAlert = '';
      if (alert) alert.textContent = '';

      if (lastStatus !== state.status) {
        announce(`${title}. ${message}`);

        if (dialog.open) {
          if (state.status === AUTH_STATUS.READY) {
            primary.focus();
          } else if (state.status === AUTH_STATUS.WAITING) {
            openLink.focus();
          } else {
            statePanel.focus();
          }
        }
      }
    }
  }

  function render(state) {
    if (!state || fatalMode) return;
    currentState = state;
    renderSteps(state);
    renderStatePanel(state);
    syncExpiry(state);
    lastStatus = state.status;
  }

  function legacyCopy(text) {
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    (dialog.open ? dialog : document.body).append(field);
    field.select();

    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }

    field.remove();
    return copied;
  }

  async function copyText(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return legacyCopy(text);
      }
    }

    return legacyCopy(text);
  }

  function flashButton(button, message) {
    const resetLabel =
      button === copyLink ? 'Copy sign-in link' : 'Copy origin';
    const timer = labelTimers.get(button);

    if (timer) window.clearTimeout(timer);
    button.textContent = message;

    labelTimers.set(
      button,
      window.setTimeout(() => {
        button.textContent = resetLabel;
        labelTimers.delete(button);
      }, 2000),
    );
  }

  async function handleCopyLink() {
    const link = safeOpenUrl(currentState?.deepLink);
    if (!link) return;
    const copied = await copyText(link);
    flashButton(copyLink, copied ? 'Copied!' : 'Copy failed');
    if (!copyLink.hidden) copyLink.focus();
    announce(
      copied
        ? 'Sign-in link copied.'
        : 'Could not copy the sign-in link. Select it manually instead.',
    );
  }

  async function handleCopyOrigin() {
    const copied = await copyText(window.location.origin);
    flashButton(copyOrigin, copied ? 'Copied!' : 'Copy failed');
    copyOrigin.focus();
    announce(copied ? 'Site origin copied.' : 'Could not copy the site origin.');
  }

  async function handlePrimary() {
    if (fatalMode) {
      window.location.reload();
      return;
    }
    if (!controller) return;
    await controller.handlePrimary();
  }

  async function handleAlternate() {
    if (!controller) return;

    if (currentState?.status === AUTH_STATUS.WAITING) {
      await controller.startSignIn();
      return;
    }

    if (currentState?.error?.action === 'retry-session') {
      await controller.startSignIn();
    }
  }

  function open() {
    fatalMode = false;
    allowClose = false;
    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function close() {
    allowClose = true;
    if (dialog.open) {
      dialog.close();
    } else {
      allowClose = false;
      onClose();
    }
  }

  function presentFatalError(title, message) {
    fatalMode = true;
    stopExpiryTimer();
    if (!dialog.open) dialog.showModal();

    setup.hidden = true;
    statePanel.hidden = false;
    statePanel.dataset.status = AUTH_STATUS.ERROR;
    stateTitle.textContent = title;
    stateMessage.textContent = message;
    progress.hidden = true;
    qrPanel.hidden = true;
    connection.hidden = true;
    actions.hidden = false;
    primary.hidden = false;
    primary.disabled = false;
    primary.textContent = 'Reload page';
    alternate.hidden = true;
    stepItems.forEach((item) => setStep(item, 'pending'));
    showAlert(message);
    primary.focus();
  }

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    announce('Sign-in is required to play Toon Man.');
  });

  dialog.addEventListener('close', () => {
    if (!allowClose) {
      dialog.showModal();
      return;
    }

    stopExpiryTimer();
    allowClose = false;
    onClose();
  });

  primary.addEventListener('click', () => {
    void handlePrimary();
  });
  alternate.addEventListener('click', () => {
    void handleAlternate();
  });
  copyLink.addEventListener('click', () => {
    void handleCopyLink();
  });
  copyOrigin.addEventListener('click', () => {
    void handleCopyOrigin();
  });

  originValue.textContent = window.location.origin;
  setup.hidden = config.configured;
  renderExpiry(0);

  return {
    open,
    close,
    render,
    presentFatalError,
    setController(nextController) {
      controller = nextController;
    },
  };
}
