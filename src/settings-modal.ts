import { prefersReducedMotion } from './ui-feedback.ts';

interface SettingsModal {
  readonly open: boolean;
  readonly visible: boolean;
  show(heading: HTMLElement): void;
  close(): void;
}

export interface SettingsModalOptions {
  readonly reducedMotion?: () => boolean;
  readonly closeFallbackMs?: number;
}

export function settingsModalFor(
  dialog: HTMLDialogElement,
  app: HTMLElement,
  options: SettingsModalOptions = {},
): SettingsModal {
  const isReduced = options.reducedMotion ?? prefersReducedMotion;
  const closeFallbackMs = options.closeFallbackMs ?? 240;

  if (typeof dialog.showModal === 'function') {
    let closing = false;
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    let endHandler: ((event: Event) => void) | null = null;

    const clearClosing = (): void => {
      if (closeTimer !== null) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      if (endHandler) {
        dialog.removeEventListener('animationend', endHandler);
        endHandler = null;
      }
      closing = false;
      dialog.classList.remove('is-closing');
    };

    const finishClose = (): void => {
      clearClosing();
      if (dialog.open) dialog.close();
    };

    const modal: SettingsModal = {
      get open() { return dialog.open && !closing; },
      get visible() { return dialog.open; },
      show(heading) {
        if (closing) {
          clearClosing();
          heading.focus();
          return;
        }
        if (!dialog.open) dialog.showModal();
        heading.focus();
      },
      close() {
        if (!dialog.open || closing) return;
        if (isReduced()) {
          dialog.close();
          return;
        }
        closing = true;
        dialog.classList.add('is-closing');
        endHandler = (event: Event) => {
          if (event.target === dialog) finishClose();
        };
        dialog.addEventListener('animationend', endHandler);
        closeTimer = setTimeout(finishClose, closeFallbackMs);
      },
    };

    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      modal.close();
    });
    return modal;
  }

  const title = dialog.querySelector<HTMLElement>('#settingsTitle');
  const backdrop = document.createElement('div');
  backdrop.className = 'settings-backdrop';
  backdrop.hidden = true;
  dialog.classList.add('settings-panel--fallback');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  document.body.append(backdrop, dialog);

  let closing = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let endHandler: ((event: Event) => void) | null = null;

  const clearClosing = (): void => {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (endHandler) {
      dialog.removeEventListener('animationend', endHandler);
      endHandler = null;
    }
    closing = false;
    dialog.classList.remove('is-closing');
    backdrop.classList.remove('is-closing');
  };

  const finalizeClose = (): void => {
    clearClosing();
    if (!dialog.hasAttribute('open')) return;
    dialog.removeAttribute('open');
    backdrop.hidden = true;
    app.removeAttribute('aria-hidden');
    dialog.dispatchEvent(new Event('close'));
  };

  const modal: SettingsModal = {
    get open() { return dialog.hasAttribute('open') && !closing; },
    get visible() { return dialog.hasAttribute('open'); },
    show(heading) {
      if (closing) {
        clearClosing();
        heading.focus();
        return;
      }
      dialog.setAttribute('open', '');
      backdrop.hidden = false;
      heading.focus();
      app.setAttribute('aria-hidden', 'true');
    },
    close() {
      if (!dialog.hasAttribute('open') || closing) return;
      if (isReduced()) {
        finalizeClose();
        return;
      }
      closing = true;
      dialog.classList.add('is-closing');
      backdrop.classList.add('is-closing');
      endHandler = (event: Event) => {
        if (event.target === dialog) finalizeClose();
      };
      dialog.addEventListener('animationend', endHandler);
      closeTimer = setTimeout(finalizeClose, closeFallbackMs);
    },
  };

  backdrop.addEventListener('click', () => modal.close());
  document.addEventListener('focusin', (event) => {
    if (modal.visible && event.target instanceof Node && !dialog.contains(event.target)) title?.focus();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      modal.close();
      return;
    }
    if (event.key !== 'Tab') return;

    const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, summary, a[href], [tabindex="0"]'))
      .filter((control) => !control.matches(':disabled')
        && control.getAttribute('tabindex') !== '-1'
        && (typeof control.tabIndex !== 'number' || control.tabIndex >= 0)
        && control.getClientRects().length > 0);
    const active = document.activeElement;
    if (!active || !controls.length) return;
    const flag = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
    const ordered = event.shiftKey ? controls.reverse() : controls;
    const next = ordered.find((control) => active.compareDocumentPosition(control) & flag) ?? ordered[0];
    event.preventDefault();
    next?.focus();
  });
  return modal;
}
