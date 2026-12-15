import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSegmentedControl } from '../src/segmented-control.ts';

type Listener = (event: FakeEvent) => void;

interface FakeEvent {
  type: string;
  target: unknown;
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
}

function makeEvent(type: string, extra: Partial<FakeEvent> = {}): FakeEvent {
  return {
    type,
    target: null,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...extra,
  };
}

class FakeClassList {
  private readonly set = new Set<string>();
  toggle(token: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.set.has(token)) {
        this.set.delete(token);
        return false;
      }
      this.set.add(token);
      return true;
    }
    if (force) this.set.add(token);
    else this.set.delete(token);
    return force;
  }
  contains(token: string): boolean {
    return this.set.has(token);
  }
}

class FakeRadioButton {
  value: string;
  disabled = false;
  tabIndex = -1;
  focused = false;
  readonly classList = new FakeClassList();
  private readonly attrs = new Map<string, string>();
  root: FakeSegmentedRoot;

  constructor(root: FakeSegmentedRoot, value: string, checked = false) {
    this.root = root;
    this.value = value;
    this.attrs.set('role', 'radio');
    this.attrs.set('aria-checked', String(checked));
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, val: string): void {
    this.attrs.set(name, val);
  }
  closest(selector: string): FakeRadioButton | null {
    return selector === '[role="radio"]' ? this : null;
  }
  focus(): void {
    this.focused = true;
  }
}

class FakeThumb {
  readonly style: Record<string, string> = {};
}

class FakeSegmentedRoot {
  readonly thumb: FakeThumb | null;
  readonly buttons: FakeRadioButton[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(withThumb = true) {
    this.thumb = withThumb ? new FakeThumb() : null;
  }

  addButton(value: string, checked = false): FakeRadioButton {
    const btn = new FakeRadioButton(this, value, checked);
    this.buttons.push(btn);
    return btn;
  }

  contains(node: unknown): boolean {
    return this.buttons.includes(node as FakeRadioButton);
  }

  querySelector<T>(selector: string): T | null {
    if (selector === '.segmented__thumb') return this.thumb as T | null;
    return null;
  }

  querySelectorAll<T>(selector: string): T[] {
    if (selector === '[role="radio"]') return this.buttons as unknown as T[];
    return [];
  }

  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  emit(event: FakeEvent): void {
    for (const fn of Array.from(this.listeners.get(event.type) ?? [])) {
      fn(event);
    }
  }
}

test('createSegmentedControl은 초기 상태·클릭 선택·중복 클릭 무시를 처리한다', () => {
  const root = new FakeSegmentedRoot();
  const dark = root.addButton('dark', true);
  const light = root.addButton('light', false);
  const system = root.addButton('system', false);

  const control = createSegmentedControl(root as unknown as HTMLElement);
  const changes: string[] = [];
  control.onChange((v) => changes.push(v));

  assert.equal(control.value, 'dark');
  assert.equal(dark.tabIndex, 0);
  assert.equal(light.tabIndex, -1);
  assert.equal(dark.classList.contains('is-selected'), true);
  assert.equal(root.thumb?.style.width, 'calc((100% - 6px) / 3)');
  assert.equal(root.thumb?.style.transform, 'translateX(0%)');

  // Same item click must not fire duplicate change events.
  root.emit(makeEvent('click', { target: dark }));
  assert.deepEqual(changes, []);

  root.emit(makeEvent('click', { target: light }));
  assert.equal(control.value, 'light');
  assert.deepEqual(changes, ['light']);
  assert.equal(dark.getAttribute('aria-checked'), 'false');
  assert.equal(dark.tabIndex, -1);
  assert.equal(light.getAttribute('aria-checked'), 'true');
  assert.equal(light.tabIndex, 0);
  assert.equal(root.thumb?.style.transform, 'translateX(100%)');

  // Programmatic setter syncs UI without triggering listeners.
  control.value = 'system';
  assert.deepEqual(changes, ['light']);
  assert.equal(system.getAttribute('aria-checked'), 'true');
  assert.equal(root.thumb?.style.transform, 'translateX(200%)');
});

test('createSegmentedControl은 WAI-ARIA 방향키·Home·End 순환 탐색을 지원한다', () => {
  const root = new FakeSegmentedRoot();
  const b0 = root.addButton('economy', false);
  const b1 = root.addButton('balanced', true);
  const b2 = root.addButton('high', false);

  const control = createSegmentedControl(root as unknown as HTMLElement);
  const changes: string[] = [];
  control.onChange((v) => changes.push(v));

  const evRight = makeEvent('keydown', { target: b1, key: 'ArrowRight' });
  root.emit(evRight);
  assert.equal(evRight.defaultPrevented, true);
  assert.equal(control.value, 'high');
  assert.equal(b2.focused, true);

  // Wrap around from last item to first.
  root.emit(makeEvent('keydown', { target: b2, key: 'ArrowRight' }));
  assert.equal(control.value, 'economy');
  assert.equal(b0.focused, true);

  // Wrap backward from first item to last.
  root.emit(makeEvent('keydown', { target: b0, key: 'ArrowLeft' }));
  assert.equal(control.value, 'high');

  root.emit(makeEvent('keydown', { target: b2, key: 'Home' }));
  assert.equal(control.value, 'economy');

  root.emit(makeEvent('keydown', { target: b0, key: 'End' }));
  assert.equal(control.value, 'high');

  assert.deepEqual(changes, ['high', 'economy', 'high', 'economy', 'high']);
});

test('단일 옵션 및 미존재 값 폴백을 안전하게 처리한다 (iOS 12 2D 호환)', () => {
  const root = new FakeSegmentedRoot();
  const only2d = root.addButton('2d', false);

  const control = createSegmentedControl(root as unknown as HTMLElement);
  const changes: string[] = [];
  control.onChange((v) => changes.push(v));

  // Even if '3d' option is stripped out, value falls back cleanly to '2d'.
  control.value = '3d';
  assert.equal(control.value, '2d');
  assert.equal(only2d.getAttribute('aria-checked'), 'true');
  assert.equal(only2d.tabIndex, 0);
  assert.equal(root.thumb?.style.width, 'calc(100% - 6px)');
  assert.equal(root.thumb?.style.transform, 'translateX(0%)');

  // Navigating on a single option does not emit spurious change.
  const arrow = makeEvent('keydown', { target: only2d, key: 'ArrowRight' });
  root.emit(arrow);
  assert.equal(arrow.defaultPrevented, true);
  assert.deepEqual(changes, []);
});
