import idleRightUrl from '../../images/spriteStandRight.png';
import idleLeftUrl from '../../images/spriteStandLeft.png';
import runRightUrl from '../../images/spriteRunRight.png';
import runLeftUrl from '../../images/spriteRunLeft.png';
import backgroundUrl from '../../images/City1.png';

const GRAVITY = 1.5;
const PLAYER_SPEED = 7;
const JUMP_STRENGTH = -25;
const SPRITE_SOURCE_HEIGHT = 400;
const FLOOR_Y = 576;
const FRAME_DURATION = 1000 / 60;

const IMAGE_URLS = {
  idleRight: idleRightUrl,
  idleLeft: idleLeftUrl,
  runRight: runRightUrl,
  runLeft: runLeftUrl,
  background: backgroundUrl,
};

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load ${source}`));
    image.src = source;
  });
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

class Player {
  constructor(images) {
    this.position = { x: 100, y: 100 };
    this.velocity = { x: 0, y: 0 };
    this.width = 66;
    this.height = 150;
    this.onGround = false;
    this.direction = 'right';
    this.frame = 0;
    this.frameAccumulator = 0;
    this.animationKey = 'idleRight';
    this.animations = {
      idleRight: {
        image: images.idleRight,
        frameWidth: 177,
        frameCount: 60,
        drawWidth: 66,
      },
      idleLeft: {
        image: images.idleLeft,
        frameWidth: 177,
        frameCount: 60,
        drawWidth: 66,
      },
      runRight: {
        image: images.runRight,
        frameWidth: 341,
        frameCount: 30,
        drawWidth: 127.875,
      },
      runLeft: {
        image: images.runLeft,
        frameWidth: 341,
        frameCount: 30,
        drawWidth: 127.875,
      },
    };
  }

  update(input, timeScale) {
    const movingRight = input.right;
    const movingLeft = input.left;

    if (movingRight && !movingLeft) {
      this.direction = 'right';
    } else if (movingLeft && !movingRight) {
      this.direction = 'left';
    }

    this.velocity.y +=
      (GRAVITY + (input.down && !this.onGround ? GRAVITY * 1.4 : 0)) *
      timeScale;
    this.position.y += this.velocity.y * timeScale;

    if (this.position.y + this.height >= FLOOR_Y) {
      this.position.y = FLOOR_Y - this.height;
      this.velocity.y = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }

    if (input.jump && this.onGround) {
      this.velocity.y = JUMP_STRENGTH;
      this.onGround = false;
    }

    this.updateAnimation(movingRight || movingLeft, timeScale);
  }

  updateAnimation(isMoving, timeScale) {
    let nextAnimation;

    if (!this.onGround) {
      nextAnimation = this.direction === 'right' ? 'runRight' : 'runLeft';
    } else if (isMoving) {
      nextAnimation = this.direction === 'right' ? 'runRight' : 'runLeft';
    } else {
      nextAnimation = this.direction === 'right' ? 'idleRight' : 'idleLeft';
    }

    if (nextAnimation !== this.animationKey) {
      this.animationKey = nextAnimation;
      this.frame = 0;
      this.frameAccumulator = 0;
    }

    const animation = this.animations[this.animationKey];
    const frameStep = this.onGround ? 3 : 2;
    this.width = animation.drawWidth;
    this.frameAccumulator += timeScale;

    while (this.frameAccumulator >= frameStep) {
      this.frameAccumulator -= frameStep;
      this.frame = (this.frame + 1) % animation.frameCount;
    }
  }

  draw(context) {
    const animation = this.animations[this.animationKey];
    context.drawImage(
      animation.image,
      animation.frameWidth * this.frame,
      0,
      animation.frameWidth,
      SPRITE_SOURCE_HEIGHT,
      this.position.x,
      this.position.y,
      animation.drawWidth,
      this.height,
    );
  }
}

export function createGame() {
  const canvas = document.querySelector('#game-canvas');
  const context = canvas.getContext('2d');
  const fpsValue = document.querySelector('#fps-value');
  const timeValue = document.querySelector('#time-value');
  const scoreValue = document.querySelector('#score-value');
  const stageHint = document.querySelector('#game-controls-hint');

  let imagesPromise = null;
  let images = null;
  let player = null;
  let active = false;
  let rafId = 0;
  let scrollOffset = 0;
  let elapsed = 0;
  let lastTimestamp = 0;
  let fpsFrames = 0;
  let fpsStartedAt = 0;
  let hintDismissed = false;

  const keys = {
    left: false,
    right: false,
    jump: false,
    down: false,
  };

  const touch = {
    left: false,
    right: false,
    jump: false,
    down: false,
  };

  function loadImages() {
    if (!imagesPromise) {
      imagesPromise = Promise.all(
        Object.entries(IMAGE_URLS).map(async ([key, source]) => [
          key,
          await loadImage(source),
        ]),
      )
        .then((entries) => {
          images = Object.fromEntries(entries);
          return images;
        })
        .catch((error) => {
          imagesPromise = null;
          throw error;
        });
    }
    return imagesPromise;
  }

  function prepare() {
    return loadImages();
  }

  function dismissHint() {
    if (hintDismissed) return;
    hintDismissed = true;
    stageHint?.classList.add('is-hidden');
  }

  function updateHud(deltaMs) {
    fpsFrames += 1;
    fpsStartedAt += deltaMs;
    if (fpsStartedAt >= 500) {
      if (fpsValue) {
        fpsValue.textContent = String(
          Math.round((fpsFrames * 1000) / fpsStartedAt),
        );
      }
      fpsFrames = 0;
      fpsStartedAt = 0;
    }

    if (timeValue) {
      const next = Math.floor(elapsed / 1000);
      if (timeValue.textContent !== formatTime(next)) {
        timeValue.textContent = formatTime(next);
      }
    }

    if (scoreValue) {
      const score = String(Math.floor(scrollOffset / 10));
      if (scoreValue.textContent !== score) {
        scoreValue.textContent = score;
      }
    }
  }

  function drawBackground() {
    const parallax = scrollOffset * 0.66;
    const startIndex = Math.max(0, Math.floor(parallax / canvas.width));
    const endIndex = startIndex + 2;

    for (let index = startIndex; index <= endIndex; index += 1) {
      context.drawImage(
        images.background,
        index * canvas.width - parallax,
        0,
        canvas.width,
        canvas.height,
      );
    }
  }

  function updateWorld(timeScale) {
    const input = {
      left: keys.left || touch.left,
      right: keys.right || touch.right,
      jump: keys.jump || touch.jump,
      down: keys.down || touch.down,
    };

    if (input.jump || input.left || input.right || input.down) {
      dismissHint();
    }

    player.update(input, timeScale);

    const step = PLAYER_SPEED * timeScale;

    if (input.right && !input.left && player.position.x < 400) {
      player.position.x += step;
    } else if (
      input.left &&
      !input.right &&
      (player.position.x > 100 || (scrollOffset === 0 && player.position.x > 0))
    ) {
      player.position.x -= step;
    } else if (input.right && !input.left) {
      scrollOffset += step;
    } else if (input.left && !input.right && scrollOffset > 0) {
      scrollOffset = Math.max(0, scrollOffset - step);
    }
  }

  function animate(timestamp) {
    if (!active) return;
    rafId = requestAnimationFrame(animate);

    const deltaMs = Math.max(0, Math.min(timestamp - lastTimestamp, 50));
    lastTimestamp = timestamp;
    elapsed += deltaMs;

    updateWorld(deltaMs / FRAME_DURATION);
    context.clearRect(0, 0, canvas.width, canvas.height);
    drawBackground();
    player.draw(context);
    updateHud(deltaMs);
  }

  function resetControls() {
    keys.left = false;
    keys.right = false;
    keys.jump = false;
    keys.down = false;
    touch.left = false;
    touch.right = false;
    touch.jump = false;
    touch.down = false;
    document
      .querySelectorAll('.control-btn.is-pressed, .action-btn.is-pressed')
      .forEach((button) => button.classList.remove('is-pressed'));
  }

  function resetHud() {
    if (fpsValue) fpsValue.textContent = '0';
    if (timeValue) timeValue.textContent = '0:00';
    if (scoreValue) scoreValue.textContent = '0';
  }

  function start() {
    if (active) return;
    if (!images) {
      throw new Error('The game must be prepared before it can start.');
    }

    player = new Player(images);
    scrollOffset = 0;
    elapsed = 0;
    fpsFrames = 0;
    fpsStartedAt = 0;
    hintDismissed = false;
    lastTimestamp = performance.now();
    resetControls();
    resetHud();
    stageHint?.classList.remove('is-hidden');
    active = true;
    canvas.focus({ preventScroll: true });
    rafId = requestAnimationFrame(animate);
  }

  function stop() {
    active = false;
    cancelAnimationFrame(rafId);
    resetControls();
    resetHud();
  }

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

  function handleKeyDown(event) {
    if (!active || isInteractiveTarget(event.target)) return;

    switch (event.key) {
      case 'ArrowLeft':
      case 'a':
      case 'A':
        keys.left = true;
        event.preventDefault();
        break;
      case 'ArrowRight':
      case 'd':
      case 'D':
        keys.right = true;
        event.preventDefault();
        break;
      case 'ArrowUp':
      case 'w':
      case 'W':
      case ' ':
        keys.jump = true;
        event.preventDefault();
        break;
      case 'ArrowDown':
      case 's':
      case 'S':
        keys.down = true;
        event.preventDefault();
        break;
      default:
        break;
    }
  }

  function handleKeyUp(event) {
    switch (event.key) {
      case 'ArrowLeft':
      case 'a':
      case 'A':
        keys.left = false;
        break;
      case 'ArrowRight':
      case 'd':
      case 'D':
        keys.right = false;
        break;
      case 'ArrowUp':
      case 'w':
      case 'W':
      case ' ':
        keys.jump = false;
        break;
      case 'ArrowDown':
      case 's':
      case 'S':
        keys.down = false;
        break;
      default:
        break;
    }
  }

  function bindTouchControl(button) {
    const control = button.dataset.controlKey;
    const controlKey = control === 'up' ? 'jump' : control;

    if (!(controlKey in touch)) return;

    const press = (event) => {
      event.preventDefault();
      touch[controlKey] = true;
      button.classList.add('is-pressed');
      if (event.pointerId !== undefined) {
        button.setPointerCapture?.(event.pointerId);
      }
    };

    const release = () => {
      touch[controlKey] = false;
      button.classList.remove('is-pressed');
    };

    button.addEventListener('pointerdown', press);
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    button.addEventListener('click', (event) => {
      if (event.detail !== 0) return;
      touch[controlKey] = true;
      button.classList.add('is-pressed');
      window.setTimeout(() => {
        touch[controlKey] = false;
        button.classList.remove('is-pressed');
      }, 180);
    });
  }

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', resetControls);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetControls();
  });
  canvas.addEventListener('pointerdown', () => canvas.focus({ preventScroll: true }));
  document
    .querySelectorAll('.control-btn, .action-btn')
    .forEach(bindTouchControl);

  return {
    prepare,
    start,
    stop,
    get isActive() {
      return active;
    },
    resetInput: resetControls,
  };
}
