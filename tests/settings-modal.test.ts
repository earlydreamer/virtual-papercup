import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsModalFor } from '../src/settings-modal.ts';

type Listener = (event: FakeEvent) => void;

interface FakeEvent {
  type: string;
  target?: unknown;
  key?: string;
  defaultPrevented: boolean;
  preventDefault(): void;
}

function createEvent(type: string, extra: Partial<FakeEvent> = {}): FakeEvent {
  return {
    type,
    target: undefined,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...extra,
  };
}

class FakeClassList {
  private readonly set = new Set<string>();
  add(...tokens: string[]): void { tokens.forEach((t) => this.set.add(t)); }
  remove(...tokens: string[]): void { tokens.forEach((t) => this.set.delete(t)); }
  contains(token: string): boolean { return this.set.has(token); }
}

class FakeElement {
  className = '';
  hidden = false;
  open = false;
  focused = false;
  readonly classList = new FakeClassList();
  private readonly attrs = new Map<string, string>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private queryMap = new Map<string, FakeElement>();

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name === 'open') this.open = true;
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
    if (name === 'open') this.open = false;
  }
  hasAttribute(name: string): boolean { return this.attrs.has(name); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  focus(): void { this.focused = true; }
  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) { set = new Set(); this.listeners.set(type, set); }
    set.add(fn);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatchEvent(event: FakeEvent): boolean {
    if (event.target === undefined) event.target = this;
    for (const fn of Array.from(this.listeners.get(event.type) ?? [])) fn(event);
    return !event.defaultPrevented;
  }
  setQuery(selector: string, el: FakeElement): void { this.queryMap.set(selector, el); }
  querySelector<T = FakeElement>(selector: string): T | null {
    return (this.queryMap.get(selector) as T | undefined) ?? null;
  }
  querySelectorAll(): FakeElement[] { return []; }
  contains(node: unknown): boolean { return node === this; }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('네이티브 dialog는 닫기 애니메이션 후 dialog.close를 호출한다', () => {
  const dialog = new FakeElement();
  const app = new FakeElement();
  const heading = new FakeElement();
  let closeCalls = 0;

  Object.assign(dialog, {
    showModal() { dialog.open = true; },
    close() {
      closeCalls++;
      dialog.open = false;
      dialog.dispatchEvent(createEvent('close'));
    },
  });

  const modal = settingsModalFor(
    dialog as unknown as HTMLDialogElement,
    app as unknown as HTMLElement,
    { reducedMotion: () => false, closeFallbackMs: 80 },
  );

  modal.show(heading as unknown as HTMLElement);
  assert.equal(modal.open, true);
  assert.equal(heading.focused, true);

  modal.close();
  assert.equal(modal.open, false);
  assert.equal(dialog.open, true);
  assert.equal(dialog.classList.contains('is-closing'), true);
  assert.equal(closeCalls, 0);

  // Ignore unrelated descendant animationend events.
  dialog.dispatchEvent(createEvent('animationend', { target: new FakeElement() }));
  assert.equal(closeCalls, 0);

  dialog.dispatchEvent(createEvent('animationend', { target: dialog }));
  assert.equal(closeCalls, 1);
  assert.equal(dialog.open, false);
  assert.equal(dialog.classList.contains('is-closing'), false);
});

test('네이티브 dialog는 animationend가 없어도 폴백 시간 뒤 닫히며 재열기로 닫기를 취소한다', async () => {
  const dialog = new FakeElement();
  const app = new FakeElement();
  const heading = new FakeElement();
  let closeCalls = 0;

  Object.assign(dialog, {
    showModal() { dialog.open = true; },
    close() {
      closeCalls++;
      dialog.open = false;
      dialog.dispatchEvent(createEvent('close'));
    },
  });

  const modal = settingsModalFor(
    dialog as unknown as HTMLDialogElement,
    app as unknown as HTMLElement,
    { reducedMotion: () => false, closeFallbackMs: 40 },
  );

  modal.show(heading as unknown as HTMLElement);
  const cancelEvent = createEvent('cancel');
  dialog.dispatchEvent(cancelEvent);
  assert.equal(cancelEvent.defaultPrevented, true);
  assert.equal(dialog.classList.contains('is-closing'), true);

  heading.focused = false;
  modal.show(heading as unknown as HTMLElement);
  assert.equal(modal.open, true);
  assert.equal(dialog.classList.contains('is-closing'), false);
  assert.equal(heading.focused, true);

  await wait(60);
  assert.equal(closeCalls, 0);
  assert.equal(dialog.open, true);

  modal.close();
  await wait(60);
  assert.equal(closeCalls, 1);
  assert.equal(dialog.open, false);
});

test('감소 모션 설정에서는 네이티브 dialog를 즉시 닫는다', () => {
  const dialog = new FakeElement();
  const app = new FakeElement();
  const heading = new FakeElement();
  let closeCalls = 0;

  Object.assign(dialog, {
    showModal() { dialog.open = true; },
    close() {
      closeCalls++;
      dialog.open = false;
    },
  });

  const modal = settingsModalFor(
    dialog as unknown as HTMLDialogElement,
    app as unknown as HTMLElement,
    { reducedMotion: () => true },
  );

  modal.show(heading as unknown as HTMLElement);
  modal.close();
  assert.equal(closeCalls, 1);
  assert.equal(dialog.classList.contains('is-closing'), false);
});

test('showModal 미지원 환경에서도 폴백 백드롭과 함께 닫기 전환을 처리한다', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevDocument = g.document;
  const prevNode = g.Node;

  const docListeners = new Map<string, Set<Listener>>();
  const createdElements: FakeElement[] = [];
  const appended: unknown[] = [];

  g.Node = FakeElement;
  g.document = {
    activeElement: null,
    createElement() {
      const el = new FakeElement();
      createdElements.push(el);
      return el;
    },
    body: {
      append(...nodes: unknown[]) { appended.push(...nodes); },
    },
    addEventListener(type: string, fn: Listener) {
      let set = docListeners.get(type);
      if (!set) { set = new Set(); docListeners.set(type, set); }
      set.add(fn);
    },
    removeEventListener(type: string, fn: Listener) {
      docListeners.get(type)?.delete(fn);
    },
  };

  try {
    const dialog = new FakeElement();
    const app = new FakeElement();
    const heading = new FakeElement();
    dialog.setQuery('#settingsTitle', heading);

    let closeDispatched = 0;
    dialog.addEventListener('close', () => { closeDispatched++; });

    const modal = settingsModalFor(
      dialog as unknown as HTMLDialogElement,
      app as unknown as HTMLElement,
      { reducedMotion: () => false, closeFallbackMs: 40 },
    );

    const backdrop = createdElements[0];
    assert.ok(backdrop);
    assert.equal(appended.length, 2);

    modal.show(heading as unknown as HTMLElement);
    assert.equal(modal.open, true);
    assert.equal(backdrop.hidden, false);
    assert.equal(app.getAttribute('aria-hidden'), 'true');

    // Escape triggers animated close.
    dialog.dispatchEvent(createEvent('keydown', { key: 'Escape' }));
    assert.equal(modal.open, false);
    assert.equal(dialog.classList.contains('is-closing'), true);
    assert.equal(backdrop.classList.contains('is-closing'), true);
    assert.equal(closeDispatched, 0);

    await wait(60);
    assert.equal(dialog.hasAttribute('open'), false);
    assert.equal(backdrop.hidden, true);
    assert.equal(app.hasAttribute('aria-hidden'), false);
    assert.equal(closeDispatched, 1);

    // Backdrop click also closes cleanly.
    modal.show(heading as unknown as HTMLElement);
    backdrop.dispatchEvent(createEvent('click'));
    dialog.dispatchEvent(createEvent('animationend', { target: dialog }));
    assert.equal(dialog.hasAttribute('open'), false);
    assert.equal(closeDispatched, 2);
  } finally {
    g.document = prevDocument;
    g.Node = prevNode;
  }
});
