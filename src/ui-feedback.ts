const PRESS_SELECTOR = '.btn, .settings-trigger, .setting-button, .water-shortcut, .text-button, .segmented__item';
const RIPPLE_SELECTOR = '.btn, .settings-trigger, .setting-button, .water-shortcut';
const KEYBOARD_NAV_KEYS = new Set([
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Enter',
  ' ',
  'Escape',
  'Home',
  'End',
]);

const pulseTimers = new WeakMap<HTMLElement, Map<string, ReturnType<typeof setTimeout>>>();

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Retriggers a temporary CSS state/animation class while coalescing rapid taps. */
export function pulseElement(
  el: HTMLElement,
  className: string,
  durationMs = 520,
  reducedMotion: () => boolean = prefersReducedMotion,
): void {
  let timers = pulseTimers.get(el);
  if (!timers) {
    timers = new Map();
    pulseTimers.set(el, timers);
  }
  const previous = timers.get(className);
  if (previous !== undefined) {
    clearTimeout(previous);
    timers.delete(className);
  }
  const wasActive = el.classList.contains(className);
  if (wasActive) el.classList.remove(className);
  if (reducedMotion()) return;

  // Force a reflow only when restarting an already-active animation class.
  if (wasActive) void el.offsetWidth;
  el.classList.add(className);
  const timer = setTimeout(() => {
    el.classList.remove(className);
    timers.delete(className);
  }, durationMs);
  timers.set(className, timer);
}

export interface UiFeedbackOptions {
  readonly reducedMotion?: () => boolean;
  readonly minPressMs?: number;
  readonly rippleMs?: number;
}

function findFeedbackTarget(target: EventTarget | null): HTMLElement | null {
  if (!target || typeof (target as Element).closest !== 'function') return null;
  const el = (target as Element).closest<HTMLElement>(PRESS_SELECTOR);
  if (!el) return null;
  if ((el as HTMLButtonElement).disabled || el.hasAttribute?.('disabled') || el.getAttribute?.('aria-disabled') === 'true') {
    return null;
  }
  return el;
}

/** Attaches shared pressed-state latching and tap ripples across UI buttons. */
export function initUiFeedback(root: Document = document, options: UiFeedbackOptions = {}): () => void {
  const isReduced = options.reducedMotion ?? prefersReducedMotion;
  const minPressMs = options.minPressMs ?? 110;
  const rippleMs = options.rippleMs ?? 480;

  const pressedAt = new WeakMap<HTMLElement, number>();
  const releaseTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
  const activeTargets = new Set<HTMLElement>();
  const rippleTimers = new Set<ReturnType<typeof setTimeout>>();

  const spawnRipple = (button: HTMLElement, event: PointerEvent): void => {
    const existing = button.querySelectorAll?.('.tap-ripple');
    if (existing && existing.length >= 2) {
      for (let i = 0; i <= existing.length - 2; i++) {
        existing[i]?.remove();
      }
    }

    const doc = button.ownerDocument ?? root;
    const ripple = doc.createElement('span');
    ripple.className = 'tap-ripple';
    ripple.setAttribute('aria-hidden', 'true');

    const rect = button.getBoundingClientRect();
    const width = rect.width || 44;
    const height = rect.height || 44;
    const size = Math.max(width, height) * 2.1;
    const hasCoords =
      rect.width > 0 &&
      Number.isFinite(event.clientX) &&
      Number.isFinite(event.clientY) &&
      (event.clientX !== 0 || event.clientY !== 0);
    const cx = hasCoords ? event.clientX - rect.left : width / 2;
    const cy = hasCoords ? event.clientY - rect.top : height / 2;

    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${cx - size / 2}px`;
    ripple.style.top = `${cy - size / 2}px`;
    button.appendChild(ripple);

    let removed = false;
    const remove = (): void => {
      if (removed) return;
      removed = true;
      clearTimeout(timer);
      rippleTimers.delete(timer);
      ripple.removeEventListener('animationend', remove);
      ripple.remove();
    };
    const timer = setTimeout(remove, rippleMs);
    rippleTimers.add(timer);
    ripple.addEventListener('animationend', remove);
  };

  const releaseElement = (el: HTMLElement): void => {
    if (!el.classList.contains('is-pressed')) return;
    const prev = releaseTimers.get(el);
    if (prev !== undefined) {
      clearTimeout(prev);
      releaseTimers.delete(el);
    }
    const elapsed = nowMs() - (pressedAt.get(el) ?? 0);
    const delay = Math.max(0, minPressMs - elapsed);
    if (delay === 0) {
      el.classList.remove('is-pressed');
      activeTargets.delete(el);
      return;
    }
    const timer = setTimeout(() => {
      el.classList.remove('is-pressed');
      releaseTimers.delete(el);
      activeTargets.delete(el);
    }, delay);
    releaseTimers.set(el, timer);
  };

  const releaseAll = (): void => {
    for (const el of Array.from(activeTargets)) {
      releaseElement(el);
    }
  };

  const setInputModality = (modality: 'pointer' | 'keyboard'): void => {
    root.documentElement?.setAttribute?.('data-input-modality', modality);
  };

  const onPointerDown = (event: Event): void => {
    const pointerEvent = event as PointerEvent;
    if (pointerEvent.pointerType === 'mouse' && typeof pointerEvent.button === 'number' && pointerEvent.button !== 0) {
      return;
    }
    setInputModality('pointer');
    const el = findFeedbackTarget(event.target);
    if (!el) return;

    const pendingRelease = releaseTimers.get(el);
    if (pendingRelease !== undefined) {
      clearTimeout(pendingRelease);
      releaseTimers.delete(el);
    }
    el.classList.add('is-pressed');
    pressedAt.set(el, nowMs());
    activeTargets.add(el);

    if (typeof el.matches === 'function' && el.matches(RIPPLE_SELECTOR) && !isReduced()) {
      spawnRipple(el, pointerEvent);
    }
  };

  const onKeyDown = (event: Event): void => {
    const keyEvent = event as KeyboardEvent;
    if (keyEvent.metaKey || keyEvent.ctrlKey || keyEvent.altKey) return;
    if (KEYBOARD_NAV_KEYS.has(keyEvent.key)) {
      setInputModality('keyboard');
    }
  };

  const onPointerLeave = (event: Event): void => {
    const pointerEvent = event as PointerEvent;
    const el = findFeedbackTarget(event.target);
    if (!el) return;
    const related = pointerEvent.relatedTarget;
    if (related && typeof el.contains === 'function' && el.contains(related as Node)) return;
    releaseElement(el);
  };

  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('keydown', onKeyDown);
  root.addEventListener('pointerup', releaseAll);
  root.addEventListener('pointercancel', releaseAll);
  root.addEventListener('pointerleave', onPointerLeave, true);
  const view = root.defaultView;
  view?.addEventListener('blur', releaseAll);

  return () => {
    root.removeEventListener('pointerdown', onPointerDown);
    root.removeEventListener('keydown', onKeyDown);
    root.removeEventListener('pointerup', releaseAll);
    root.removeEventListener('pointercancel', releaseAll);
    root.removeEventListener('pointerleave', onPointerLeave, true);
    view?.removeEventListener('blur', releaseAll);
    root.documentElement?.removeAttribute?.('data-input-modality');
    for (const el of Array.from(activeTargets)) {
      const timer = releaseTimers.get(el);
      if (timer !== undefined) clearTimeout(timer);
      releaseTimers.delete(el);
      el.classList.remove('is-pressed');
    }
    activeTargets.clear();
    for (const timer of rippleTimers) {
      clearTimeout(timer);
    }
    rippleTimers.clear();
  };
}

export interface TransientNotice {
  show(message?: string): void;
  hide(): void;
}

export interface TransientNoticeOptions {
  readonly holdMs?: number;
  readonly exitMs?: number;
  readonly reducedMotion?: () => boolean;
}

/** Displays a one-shot visual notice that auto-dismisses without keeping residual timers. */
export function createTransientNotice(
  el: HTMLElement,
  options: TransientNoticeOptions = {},
): TransientNotice {
  const holdMs = options.holdMs ?? 1800;
  const exitMs = options.exitMs ?? 220;
  const isReduced = options.reducedMotion ?? prefersReducedMotion;

  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let exitTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = (): void => {
    if (holdTimer !== undefined) {
      clearTimeout(holdTimer);
      holdTimer = undefined;
    }
    if (exitTimer !== undefined) {
      clearTimeout(exitTimer);
      exitTimer = undefined;
    }
  };

  const hide = (): void => {
    clearTimers();
    el.classList.remove('is-entering', 'is-leaving');
    el.hidden = true;
  };

  const show = (message?: string): void => {
    clearTimers();
    el.classList.remove('is-leaving');
    if (message !== undefined) {
      const target = el.querySelector?.('.run-toast__text') ?? el;
      target.textContent = message;
    }
    el.hidden = false;

    if (isReduced()) {
      el.classList.remove('is-entering');
      holdTimer = setTimeout(hide, holdMs);
      return;
    }

    if (el.classList.contains('is-entering')) {
      el.classList.remove('is-entering');
      void el.offsetWidth;
    }
    el.classList.add('is-entering');

    holdTimer = setTimeout(() => {
      holdTimer = undefined;
      el.classList.remove('is-entering');
      el.classList.add('is-leaving');
      exitTimer = setTimeout(hide, exitMs);
    }, holdMs);
  };

  return { show, hide };
}
