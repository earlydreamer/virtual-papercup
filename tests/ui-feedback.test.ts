import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTransientNotice, initUiFeedback, pulseElement } from '../src/ui-feedback.ts';

type Listener = (event: FakeEvent) => void;

interface FakeEvent {
  type: string;
  target: unknown;
  relatedTarget?: unknown;
  pointerType?: string;
  button?: number;
  clientX?: number;
  clientY?: number;
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}

class FakeClassList {
  private readonly set = new Set<string>();
  add(...tokens: string[]): void { tokens.forEach((t) => this.set.add(t)); }
  remove(...tokens: string[]): void { tokens.forEach((t) => this.set.delete(t)); }
  contains(token: string): boolean { return this.set.has(token); }
}

class FakeEl {
  tagName: string;
  className = '';
  disabled = false;
  hidden = false;
  textContent = '';
  readonly classList = new FakeClassList();
  readonly style: Record<string, string> = {};
  readonly children: FakeEl[] = [];
  parent: FakeEl | null = null;
  readonly ownerDocument: FakeDoc;
  private readonly attrs = new Map<string, string>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly classesMatch: string[];
  offsetWidthReads = 0;
  rect = { left: 10, top: 20, width: 120, height: 48 };

  constructor(ownerDocument: FakeDoc, tagName = 'button', classesMatch: string[] = []) {
    this.ownerDocument = ownerDocument;
    this.tagName = tagName;
    this.classesMatch = classesMatch;
  }

  get offsetWidth(): number { this.offsetWidthReads++; return this.rect.width; }
  setAttribute(name: string, value: string): void { this.attrs.set(name, value); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  hasAttribute(name: string): boolean { return this.attrs.has(name); }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } { return this.rect; }
  matches(selector: string): boolean {
    return selector.split(',').map((s) => s.trim()).some((part) => this.classesMatch.includes(part));
  }
  closest(selector: string): FakeEl | null {
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parent;
    }
    return null;
  }
  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some((child) => child.contains(node));
  }
  appendChild(child: FakeEl): FakeEl {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  remove(): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }
  querySelector(selector: string): FakeEl | null {
    const cls = selector.startsWith('.') ? selector.slice(1) : selector;
    for (const child of this.children) {
      if (child.className === cls) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  querySelectorAll(selector: string): FakeEl[] {
    if (selector === '.tap-ripple') return this.children.filter((c) => c.className === 'tap-ripple');
    return [];
  }
  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) { set = new Set(); this.listeners.set(type, set); }
    set.add(fn);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatchEvent(type: string): void {
    const ev: FakeEvent = { type, target: this };
    for (const fn of Array.from(this.listeners.get(type) ?? [])) fn(ev);
  }
}

class FakeDoc {
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly rootAttrs = new Map<string, string>();
  readonly documentElement = {
    setAttribute: (name: string, value: string): void => { this.rootAttrs.set(name, value); },
    getAttribute: (name: string): string | null => this.rootAttrs.get(name) ?? null,
    removeAttribute: (name: string): void => { this.rootAttrs.delete(name); },
  };
  readonly defaultView = {
    listeners: new Map<string, Set<Listener>>(),
    addEventListener(type: string, fn: Listener) {
      let set = this.listeners.get(type);
      if (!set) { set = new Set(); this.listeners.set(type, set); }
      set.add(fn);
    },
    removeEventListener(type: string, fn: Listener) {
      this.listeners.get(type)?.delete(fn);
    },
  };

  createElement(tag: string): FakeEl {
    return new FakeEl(this, tag);
  }
  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) { set = new Set(); this.listeners.set(type, set); }
    set.add(fn);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }
  emit(event: FakeEvent): void {
    for (const fn of Array.from(this.listeners.get(event.type) ?? [])) fn(event);
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('pulseElement는 일시 클래스를 붙이고 연속 호출 시 타이머를 갱신한다', async () => {
  const doc = new FakeDoc();
  const el = new FakeEl(doc, 'div');

  pulseElement(el as unknown as HTMLElement, 'is-confirmed', 50, () => false);
  assert.equal(el.classList.contains('is-confirmed'), true);

  await wait(30);
  pulseElement(el as unknown as HTMLElement, 'is-confirmed', 60, () => false);
  assert.equal(el.classList.contains('is-confirmed'), true);

  await wait(35);
  // 35ms < 60ms after reset, so the refreshed pulse must still be active.
  assert.equal(el.classList.contains('is-confirmed'), true);

  await wait(45);
  assert.equal(el.classList.contains('is-confirmed'), false);

  el.classList.add('is-confirmed');
  pulseElement(el as unknown as HTMLElement, 'is-confirmed', 50, () => true);
  assert.equal(el.classList.contains('is-confirmed'), false);

  const pulseTarget = new FakeEl(doc, 'div');
  pulseElement(pulseTarget as unknown as HTMLElement, 'is-spill-alert', 50, () => false);
  assert.equal(pulseTarget.offsetWidthReads, 0);
  pulseElement(pulseTarget as unknown as HTMLElement, 'is-spill-alert', 50, () => false);
  assert.equal(pulseTarget.offsetWidthReads, 1);
});

test('initUiFeedback는 버튼 탭 시 눌림 상태와 리플을 만들고 정리한다', async () => {
  const doc = new FakeDoc();
  const button = new FakeEl(doc, 'button', ['.btn']);
  const innerSpan = new FakeEl(doc, 'span');
  button.appendChild(innerSpan);

  const textBtn = new FakeEl(doc, 'button', ['.text-button']);
  const disabledBtn = new FakeEl(doc, 'button', ['.btn']);
  disabledBtn.disabled = true;

  const cleanup = initUiFeedback(doc as unknown as Document, {
    reducedMotion: () => false,
    minPressMs: 35,
    rippleMs: 120,
  });

  // Clicking a descendant inside .btn latches press and adds centered/positioned ripple.
  doc.emit({ type: 'pointerdown', target: innerSpan, pointerType: 'touch', clientX: 50, clientY: 40 });
  assert.equal(button.classList.contains('is-pressed'), true);
  const ripples = button.querySelectorAll('.tap-ripple');
  assert.equal(ripples.length, 1);
  const firstRipple = ripples[0];
  assert.ok(firstRipple);
  assert.equal(firstRipple.style.width, '252px');

  // Releasing immediately still keeps .is-pressed until minPressMs elapses.
  doc.emit({ type: 'pointerup', target: innerSpan });
  assert.equal(button.classList.contains('is-pressed'), true);

  await wait(55);
  assert.equal(button.classList.contains('is-pressed'), false);

  // Finishing animation removes the ripple node immediately.
  firstRipple.dispatchEvent('animationend');
  assert.equal(button.querySelectorAll('.tap-ripple').length, 0);

  // Text buttons get press feedback without ripple.
  doc.emit({ type: 'pointerdown', target: textBtn, pointerType: 'mouse', button: 0 });
  assert.equal(textBtn.classList.contains('is-pressed'), true);
  assert.equal(textBtn.querySelectorAll('.tap-ripple').length, 0);
  doc.emit({ type: 'pointerup', target: textBtn });

  // Secondary mouse buttons and disabled buttons are ignored.
  doc.emit({ type: 'pointerdown', target: button, pointerType: 'mouse', button: 2 });
  assert.equal(button.classList.contains('is-pressed'), false);
  doc.emit({ type: 'pointerdown', target: disabledBtn, pointerType: 'touch' });
  assert.equal(disabledBtn.classList.contains('is-pressed'), false);

  // Cleanup clears active states and detaches listeners.
  doc.emit({ type: 'pointerdown', target: button, pointerType: 'touch' });
  assert.equal(button.classList.contains('is-pressed'), true);
  cleanup();
  assert.equal(button.classList.contains('is-pressed'), false);
  doc.emit({ type: 'pointerdown', target: button, pointerType: 'touch' });
  assert.equal(button.classList.contains('is-pressed'), false);
});

test('감소 모션 설정에서는 리플을 생성하지 않고 눌림만 유지한다', () => {
  const doc = new FakeDoc();
  const button = new FakeEl(doc, 'button', ['.btn']);
  const cleanup = initUiFeedback(doc as unknown as Document, { reducedMotion: () => true });

  doc.emit({ type: 'pointerdown', target: button, pointerType: 'touch', clientX: 30, clientY: 30 });
  assert.equal(button.classList.contains('is-pressed'), true);
  assert.equal(button.querySelectorAll('.tap-ripple').length, 0);

  cleanup();
});

test('initUiFeedback는 포인터와 키보드 입력 양식을 추적하고 정리한다', () => {
  const doc = new FakeDoc();
  const cleanup = initUiFeedback(doc as unknown as Document);

  doc.emit({ type: 'pointerdown', target: null, pointerType: 'mouse', button: 0 });
  assert.equal(doc.documentElement.getAttribute('data-input-modality'), 'pointer');

  doc.emit({ type: 'keydown', target: null, key: 'Tab' });
  assert.equal(doc.documentElement.getAttribute('data-input-modality'), 'keyboard');

  doc.emit({ type: 'pointerdown', target: null, pointerType: 'touch' });
  assert.equal(doc.documentElement.getAttribute('data-input-modality'), 'pointer');

  doc.emit({ type: 'keydown', target: null, key: 'Tab', ctrlKey: true });
  doc.emit({ type: 'keydown', target: null, key: 'a' });
  assert.equal(doc.documentElement.getAttribute('data-input-modality'), 'pointer');

  doc.emit({ type: 'keydown', target: null, key: 'ArrowDown' });
  assert.equal(doc.documentElement.getAttribute('data-input-modality'), 'keyboard');

  cleanup();
  assert.equal(doc.documentElement.getAttribute('data-input-modality'), null);
  doc.emit({ type: 'keydown', target: null, key: 'Tab' });
  doc.emit({ type: 'pointerdown', target: null, pointerType: 'touch' });
  assert.equal(doc.documentElement.getAttribute('data-input-modality'), null);
});

test('createTransientNotice는 유지 시간 후 퇴장 애니메이션을 거쳐 숨겨진다', async () => {
  const doc = new FakeDoc();
  const root = new FakeEl(doc, 'div');
  root.hidden = true;
  const textEl = new FakeEl(doc, 'span');
  textEl.className = 'run-toast__text';
  root.appendChild(textEl);

  const notice = createTransientNotice(root as unknown as HTMLElement, {
    holdMs: 30,
    exitMs: 30,
    reducedMotion: () => false,
  });

  notice.show('측정을 시작합니다');
  assert.equal(root.hidden, false);
  assert.equal(textEl.textContent, '측정을 시작합니다');
  assert.equal(root.classList.contains('is-entering'), true);
  assert.equal(root.classList.contains('is-leaving'), false);

  await wait(42);
  assert.equal(root.hidden, false);
  assert.equal(root.classList.contains('is-entering'), false);
  assert.equal(root.classList.contains('is-leaving'), true);

  await wait(45);
  assert.equal(root.hidden, true);
  assert.equal(root.classList.contains('is-leaving'), false);
});

test('createTransientNotice는 hide와 재호출 시 이전 타이머를 취소하고 정리한다', async () => {
  const doc = new FakeDoc();
  const root = new FakeEl(doc, 'div');
  root.hidden = true;
  const textEl = new FakeEl(doc, 'span');
  textEl.className = 'run-toast__text';
  root.appendChild(textEl);

  const notice = createTransientNotice(root as unknown as HTMLElement, {
    holdMs: 50,
    exitMs: 30,
    reducedMotion: () => false,
  });

  notice.show('첫 안내');
  await wait(20);
  notice.show('다시 시작');
  assert.equal(textEl.textContent, '다시 시작');
  assert.equal(root.offsetWidthReads, 1);

  await wait(40);
  // First 50ms timer must be cancelled so notice remains visible until new holdMs expires.
  assert.equal(root.hidden, false);
  assert.equal(root.classList.contains('is-entering'), true);

  notice.hide();
  assert.equal(root.hidden, true);
  assert.equal(root.classList.contains('is-entering'), false);
  assert.equal(root.classList.contains('is-leaving'), false);

  await wait(70);
  assert.equal(root.hidden, true);
});

test('createTransientNotice는 감소 모션에서 애니메이션 클래스 없이 holdMs 뒤 즉시 숨긴다', async () => {
  const doc = new FakeDoc();
  const root = new FakeEl(doc, 'div');
  root.hidden = true;

  const notice = createTransientNotice(root as unknown as HTMLElement, {
    holdMs: 30,
    exitMs: 50,
    reducedMotion: () => true,
  });

  notice.show('측정을 시작합니다');
  assert.equal(root.hidden, false);
  assert.equal(root.textContent, '측정을 시작합니다');
  assert.equal(root.classList.contains('is-entering'), false);
  assert.equal(root.classList.contains('is-leaving'), false);

  await wait(42);
  assert.equal(root.hidden, true);
  assert.equal(root.classList.contains('is-leaving'), false);
});
