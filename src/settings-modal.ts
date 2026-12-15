interface SettingsModal {
  readonly open: boolean;
  show(heading: HTMLElement): void;
  close(): void;
}

export function settingsModalFor(dialog: HTMLDialogElement, app: HTMLElement): SettingsModal {
  if (typeof dialog.showModal === 'function') {
    return {
      get open() { return dialog.open; },
      show(heading) {
        dialog.showModal();
        heading.focus();
      },
      close() { dialog.close(); },
    };
  }

  const title = dialog.querySelector<HTMLElement>('#settingsTitle');
  const backdrop = document.createElement('div');
  backdrop.className = 'settings-backdrop';
  backdrop.hidden = true;
  dialog.classList.add('settings-panel--fallback');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  document.body.append(backdrop, dialog);

  const modal: SettingsModal = {
    get open() { return dialog.hasAttribute('open'); },
    show(heading) {
      dialog.setAttribute('open', '');
      backdrop.hidden = false;
      heading.focus();
      app.setAttribute('aria-hidden', 'true');
    },
    close() {
      if (!modal.open) return;
      dialog.removeAttribute('open');
      backdrop.hidden = true;
      app.removeAttribute('aria-hidden');
      dialog.dispatchEvent(new Event('close'));
    },
  };

  backdrop.addEventListener('click', () => modal.close());
  document.addEventListener('focusin', (event) => {
    if (modal.open && event.target instanceof Node && !dialog.contains(event.target)) title?.focus();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      modal.close();
      return;
    }
    if (event.key !== 'Tab') return;

    const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, summary, a[href], [tabindex="0"]'))
      .filter((control) => !control.matches(':disabled') && control.getClientRects().length > 0);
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
