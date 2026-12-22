const ACTION_NAMES = ['left', 'right', 'jump', 'down', 'dash'];

const KEY_TO_ACTION = {
  ArrowLeft: 'left',
  a: 'left',
  A: 'left',
  ArrowRight: 'right',
  d: 'right',
  D: 'right',
  ArrowUp: 'jump',
  w: 'jump',
  W: 'jump',
  ' ': 'jump',
  ArrowDown: 'down',
  s: 'down',
  S: 'down',
  Shift: 'dash',
  k: 'dash',
  K: 'dash',
  x: 'dash',
  X: 'dash',
  e: 'dash',
  E: 'dash',
};

function isInteractiveTarget(target) {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        'button, a, input, textarea, select, [contenteditable="true"]',
      ),
    )
  );
}

export function createInputManager({
  onAnyAction = () => {},
  onPauseToggle = () => {},
  onRestart = () => {},
  onMuteToggle = () => {},
  isEnabled = () => true,
} = {}) {
  const sources = Object.fromEntries(ACTION_NAMES.map((name) => [name, new Set()]));
  const queued = {
    jumpPressed: false,
    jumpReleased: false,
    dashPressed: false,
  };

  function setSourceActive(action, sourceId, active) {
    const set = sources[action];
    if (!set) return;
    const wasHeld = set.size > 0;
    if (active) {
      set.add(sourceId);
      if (!wasHeld) {
        if (action === 'jump') queued.jumpPressed = true;
        if (action === 'dash') queued.dashPressed = true;
      }
    } else {
      set.delete(sourceId);
      if (wasHeld && set.size === 0 && action === 'jump') {
        queued.jumpReleased = true;
      }
    }
  }

  function clearAll() {
    for (const action of ACTION_NAMES) {
      sources[action].clear();
    }
    queued.jumpPressed = false;
    queued.jumpReleased = false;
    queued.dashPressed = false;
    document
      .querySelectorAll('.control-btn.is-pressed, .action-btn.is-pressed')
      .forEach((el) => el.classList.remove('is-pressed'));
  }

  function snapshot() {
    const snap = {
      left: sources.left.size > 0,
      right: sources.right.size > 0,
      jump: sources.jump.size > 0,
      down: sources.down.size > 0,
      dash: sources.dash.size > 0,
      jumpPressed: queued.jumpPressed,
      jumpReleased: queued.jumpReleased,
      dashPressed: queued.dashPressed,
    };
    queued.jumpPressed = false;
    queued.jumpReleased = false;
    queued.dashPressed = false;
    return snap;
  }

  function handleKeyDown(event) {
    if (!isEnabled()) return;
    if (isInteractiveTarget(event.target) && event.key !== 'Escape') return;

    if (event.key === 'Escape' || event.key === 'p' || event.key === 'P') {
      if (!event.repeat) {
        onPauseToggle();
        event.preventDefault();
      }
      return;
    }

    if (event.key === 'r' || event.key === 'R') {
      if (!event.repeat) {
        onRestart();
        event.preventDefault();
      }
      return;
    }

    if (event.key === 'm' || event.key === 'M') {
      if (!event.repeat) {
        onMuteToggle();
        event.preventDefault();
      }
      return;
    }

    const action = KEY_TO_ACTION[event.key];
    if (!action) return;

    event.preventDefault();
    if (!event.repeat) {
      onAnyAction(action);
      setSourceActive(action, `key:${event.code || event.key}`, true);
    }
  }

  function handleKeyUp(event) {
    const action = KEY_TO_ACTION[event.key];
    if (!action) return;
    setSourceActive(action, `key:${event.code || event.key}`, false);
  }

  function bindTouchButtons(buttons) {
    const cleanups = [];
    const grid = document.querySelector('.control-grid');

    // Individual buttons use sourceId keyed by element id so duplicate Jump buttons never cancel each other
    buttons.forEach((button) => {
      const rawControl = button.dataset.controlKey;
      const action = rawControl === 'up' ? 'jump' : rawControl;
      if (!sources[action]) return;
      const sourceId = `touch:${button.id || action}`;

      const press = (event) => {
        event.preventDefault();
        onAnyAction(action);
        setSourceActive(action, sourceId, true);
        button.classList.add('is-pressed');
        if (event.pointerId !== undefined && !button.closest('.control-grid')) {
          try {
            button.setPointerCapture?.(event.pointerId);
          } catch {
            // Ignore synthetic events without active pointer
          }
        }
      };

      const release = () => {
        setSourceActive(action, sourceId, false);
        button.classList.remove('is-pressed');
      };

      const onClick = (event) => {
        if (event.detail !== 0) return;
        onAnyAction(action);
        setSourceActive(action, sourceId, true);
        button.classList.add('is-pressed');
        window.setTimeout(release, 160);
      };

      button.addEventListener('pointerdown', press);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
      button.addEventListener('click', onClick);

      cleanups.push(() => {
        button.removeEventListener('pointerdown', press);
        button.removeEventListener('pointerup', release);
        button.removeEventListener('pointercancel', release);
        button.removeEventListener('lostpointercapture', release);
        button.removeEventListener('click', onClick);
      });
    });

    // Smooth thumb-slide support across the D-pad grid
    if (grid) {
      let activeSlidePointer = null;
      let slideAction = null;

      const updateSlide = (event) => {
        const el = document.elementFromPoint(event.clientX, event.clientY);
        const btn = el?.closest?.('.control-grid .control-btn');
        const nextRaw = btn?.dataset.controlKey;
        const nextAction = nextRaw === 'up' ? 'jump' : nextRaw;
        if (nextAction === slideAction) return;

        if (slideAction) {
          setSourceActive(slideAction, 'touch:slide', false);
          grid
            .querySelector(`[data-control-key="${slideAction === 'jump' ? 'up' : slideAction}"]`)
            ?.classList.remove('is-pressed');
        }
        slideAction = nextAction && sources[nextAction] ? nextAction : null;
        if (slideAction) {
          onAnyAction(slideAction);
          setSourceActive(slideAction, 'touch:slide', true);
          btn?.classList.add('is-pressed');
        }
      };

      const onSlideStart = (event) => {
        if (event.pointerType === 'mouse' && event.buttons !== 1) return;
        activeSlidePointer = event.pointerId;
        updateSlide(event);
      };

      const onSlideMove = (event) => {
        if (activeSlidePointer === null || event.pointerId !== activeSlidePointer) {
          return;
        }
        updateSlide(event);
      };

      const onSlideEnd = (event) => {
        if (event.pointerId !== activeSlidePointer) return;
        if (slideAction) {
          setSourceActive(slideAction, 'touch:slide', false);
          grid
            .querySelectorAll('.control-btn.is-pressed')
            .forEach((b) => b.classList.remove('is-pressed'));
          slideAction = null;
        }
        activeSlidePointer = null;
      };

      grid.addEventListener('pointerdown', onSlideStart);
      grid.addEventListener('pointermove', onSlideMove);
      grid.addEventListener('pointerup', onSlideEnd);
      grid.addEventListener('pointercancel', onSlideEnd);

      cleanups.push(() => {
        grid.removeEventListener('pointerdown', onSlideStart);
        grid.removeEventListener('pointermove', onSlideMove);
        grid.removeEventListener('pointerup', onSlideEnd);
        grid.removeEventListener('pointercancel', onSlideEnd);
      });
    }

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', clearAll);
  const onVis = () => {
    if (document.hidden) clearAll();
  };
  document.addEventListener('visibilitychange', onVis);

  const detachTouch = bindTouchButtons(
    Array.from(document.querySelectorAll('.control-btn, .action-btn')),
  );

  function dispose() {
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('keyup', handleKeyUp);
    window.removeEventListener('blur', clearAll);
    document.removeEventListener('visibilitychange', onVis);
    detachTouch();
  }

  return {
    snapshot,
    clearAll,
    dispose,
  };
}
