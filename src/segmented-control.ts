export interface SegmentedControl {
  get value(): string;
  set value(next: string);
  onChange(listener: (value: string) => void): () => void;
  sync(): void;
}

const KEY_NEXT = new Set(['ArrowRight', 'ArrowDown']);
const KEY_PREV = new Set(['ArrowLeft', 'ArrowUp']);

function isDisabled(button: HTMLButtonElement): boolean {
  return Boolean(button.disabled) || button.getAttribute?.('aria-disabled') === 'true';
}

function findRadioButton(target: EventTarget | null, root: HTMLElement): HTMLButtonElement | null {
  if (!target || typeof (target as Element).closest !== 'function') return null;
  const button = (target as Element).closest<HTMLButtonElement>('[role="radio"]');
  if (!button || (typeof root.contains === 'function' && !root.contains(button))) return null;
  return button;
}

/** Binds WAI-ARIA radio group state, roving tabindex, and thumb indicator positioning to a .segmented control. */
export function createSegmentedControl(root: HTMLElement): SegmentedControl {
  const listeners = new Set<(value: string) => void>();

  const getButtons = (): HTMLButtonElement[] =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('[role="radio"]'));

  const initialButtons = getButtons();
  const checked = initialButtons.find((btn) => btn.getAttribute('aria-checked') === 'true');
  let currentValue = checked?.value ?? initialButtons[0]?.value ?? '';

  const emitChange = (nextValue: string): void => {
    for (const listener of Array.from(listeners)) {
      listener(nextValue);
    }
  };

  const sync = (): void => {
    const buttons = getButtons();
    if (buttons.length === 0) return;

    let selectedIndex = buttons.findIndex((btn) => btn.value === currentValue && !isDisabled(btn));
    if (selectedIndex < 0) {
      selectedIndex = buttons.findIndex((btn) => !isDisabled(btn));
    }
    if (selectedIndex < 0) selectedIndex = 0;

    currentValue = buttons[selectedIndex]!.value;

    buttons.forEach((btn, idx) => {
      const selected = idx === selectedIndex;
      btn.setAttribute('aria-checked', String(selected));
      btn.tabIndex = selected ? 0 : -1;
      btn.classList.toggle('is-selected', selected);
    });

    const thumb = root.querySelector<HTMLElement>('.segmented__thumb');
    if (thumb) {
      const count = Math.max(1, buttons.length);
      thumb.style.width = count === 1 ? 'calc(100% - 6px)' : `calc((100% - 6px) / ${count})`;
      thumb.style.transform = `translateX(${selectedIndex * 100}%)`;
    }
  };

  const selectIndex = (index: number, focusTarget: boolean): void => {
    const buttons = getButtons();
    const target = buttons[index];
    if (!target || isDisabled(target)) return;
    if (focusTarget) target.focus?.();
    if (target.value === currentValue) {
      sync();
      return;
    }
    currentValue = target.value;
    sync();
    emitChange(currentValue);
  };

  root.addEventListener('click', (event: Event) => {
    const button = findRadioButton(event.target, root);
    if (!button || isDisabled(button)) return;
    if (button.value === currentValue) return;
    currentValue = button.value;
    sync();
    emitChange(currentValue);
  });

  root.addEventListener('keydown', (event: Event) => {
    const keyEvent = event as KeyboardEvent;
    if (keyEvent.metaKey || keyEvent.ctrlKey || keyEvent.altKey) return;

    const buttons = getButtons();
    if (buttons.length === 0) return;

    const currentBtn = findRadioButton(event.target, root);
    const activeIndex = currentBtn
      ? buttons.indexOf(currentBtn)
      : Math.max(0, buttons.findIndex((btn) => btn.value === currentValue));

    let nextIndex = -1;
    if (KEY_NEXT.has(keyEvent.key)) {
      nextIndex = (activeIndex + 1) % buttons.length;
    } else if (KEY_PREV.has(keyEvent.key)) {
      nextIndex = (activeIndex - 1 + buttons.length) % buttons.length;
    } else if (keyEvent.key === 'Home') {
      nextIndex = 0;
    } else if (keyEvent.key === 'End') {
      nextIndex = buttons.length - 1;
    }

    if (nextIndex < 0) return;
    keyEvent.preventDefault?.();

    // Skip disabled items while preserving deterministic ordering.
    const step = KEY_PREV.has(keyEvent.key) || keyEvent.key === 'End' ? -1 : 1;
    for (let offset = 0; offset < buttons.length; offset++) {
      const candidate = (nextIndex + offset * step + buttons.length) % buttons.length;
      if (!isDisabled(buttons[candidate]!)) {
        selectIndex(candidate, true);
        return;
      }
    }
  });

  sync();

  return {
    get value(): string {
      return currentValue;
    },
    set value(next: string) {
      currentValue = next;
      sync();
    },
    onChange(listener: (value: string) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sync,
  };
}
