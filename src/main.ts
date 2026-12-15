import { Cup } from './core/cup.ts';
import { calibrate, LowPassTilt, measureStability, tiltFrom, GRAVITY } from './core/attitude.ts';
import type { Calibration } from './core/attitude.ts';
import type { MotionSample, Tilt } from './core/types.ts';
import { rotateTiltByYaw, sensorTiltToScene } from './scene-coordinates.ts';
import { drawGauge, drawLevelDial, drawScene, GAUGE_PADDING } from './render.ts';
import type { CupRenderer3D } from './render-3d.ts';
import { initAudio, playSpill, playStart } from './audio.ts';
import { platform } from './platform.ts';
import type { SettingsSection } from './platform.ts';
import { settingsModalFor } from './settings-modal.ts';
import { DEFAULT_PREFERENCES, loadPreferences, savePreferences, resetPresentation, resolveTheme } from './preferences.ts';
import type { FrameLimit, Preferences, Quality, RenderMode, ResolvedTheme, ThemeMode } from './preferences.ts';
import { RenderBudget } from './render-budget.ts';
import { createSegmentedControl } from './segmented-control.ts';
import { createTransientNotice, initUiFeedback, pulseElement } from './ui-feedback.ts';

let preferences: Preferences;
try { preferences = loadPreferences(localStorage); } catch { preferences = { ...DEFAULT_PREFERENCES }; }
try { localStorage.removeItem('papercup-calibration'); } catch { /* 기존 기준은 읽지 않습니다. */ }

/** 세션 상태. 전이는 전부 사용자 조작이나 명시적 완료로만 일어난다. */
type Mode = 'idle' | 'leveling' | 'running' | 'stopped';

const canvas = must<HTMLCanvasElement>('#scene');
const ctx = context2d(canvas);
const canvas3d = must<HTMLCanvasElement>('#scene3d');
const appEl = must<HTMLElement>('#app');
const themeMode = createSegmentedControl(must<HTMLElement>('#themeMode'));
const themeHint = must<HTMLElement>('#themeHint');
const renderMode = createSegmentedControl(must<HTMLElement>('#renderMode'));
const renderStatus = must<HTMLElement>('#renderStatus');
const qualityControl = createSegmentedControl(must<HTMLElement>('#quality'));
const frameLimitControl = createSegmentedControl(must<HTMLElement>('#frameLimit'));
const cameraOptions = must<HTMLElement>('#cameraOptions');
const qualityOptions = must<HTMLElement>('#qualityOptions');
const settingsDialog = must<HTMLDialogElement>('#settingsDialog');
const settingsModal = settingsModalFor(settingsDialog, appEl);
const settingsButton = must<HTMLButtonElement>('#btnSettings');
const saveStatus = must<HTMLElement>('#settingsSaveStatus');
const applyFillStatus = must<HTMLElement>('#applyFillStatus');
const graphicsNotice = must<HTMLElement>('#graphicsNotice');
const systemLightQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-color-scheme: light)')
  : null;
let resolvedTheme: ResolvedTheme = 'dark';
let appliedThemeMode: ThemeMode | null = null;
let appliedResolvedTheme: ResolvedTheme | null = null;
let settingsOpenedAt: number | null = null;
let settingsReturnFocus: HTMLElement | null = null;
let animationTime = 0;
let renderer3d: CupRenderer3D | null = null;
let renderRequest = 0;
let activeRenderMode: '2d' | '3d' = '2d';
const gaugeCanvas = must<HTMLCanvasElement>('#gauge');
const gctx = context2d(gaugeCanvas);
let sceneWidth = 0;
let sceneHeight = 0;
let gaugeWidth = 88;
let gaugeHeight = 88;
const levelDial = must<HTMLCanvasElement>('#levelDial');
const lctx = context2d(levelDial);
let levelDialSize = 128;

const elSpills = must<HTMLElement>('#spills');
const spillsStat = elSpills.closest<HTMLElement>('.stat') ?? elSpills;
const elClock = must<HTMLElement>('#clock');
const elWater = must<HTMLElement>('#water');
const elState = must<HTMLElement>('#state');
const hudChip = must<HTMLElement>('.chip');
const elFps = must<HTMLElement>('#fpsBadge');
const hud = must<HTMLElement>('.hud');
const footerBar = must<HTMLElement>('.bar');
const liveAnnouncer = must<HTMLElement>('#liveAnnouncer');
const waterShortcut = must<HTMLButtonElement>('[data-open-water]');
const elFill = must<HTMLInputElement>('#fill');
const elKeepFill = must<HTMLInputElement>('#keepFill');
const elFillLabel = must<HTMLElement>('#fillLabel');
const elOverlay = must<HTMLElement>('#overlay');
const elNotice = must<HTMLElement>('#notice');
const elStability = must<HTMLElement>('#stability');
const elCountdown = must<HTMLElement>('#countdown');
const elProgress = must<HTMLElement>('#progress');
const elLevelHint = must<HTMLElement>('#levelHint');
const elBtnStop = must<HTMLButtonElement>('#btnStop');
const runToast = createTransientNotice(must<HTMLElement>('#runToast'));

const cards = {
  intro: must<HTMLElement>('#cardIntro'),
  level: must<HTMLElement>('#cardLevel'),
  result: must<HTMLElement>('#cardResult'),
};

const LEVEL_MS = 1500;
renderMode.value = preferences.renderMode;
elFill.value = String(preferences.fill);
elKeepFill.checked = preferences.keepFill;

let cup = new Cup({ fill: fillRatio(), keepFill: preferences.keepFill });
let calibration: Calibration | null = null;
let mode: Mode = 'idle';
let levelReturnCard: 'intro' | 'result' = 'intro';
let levelStart = 0;
let levelSamples: MotionSample[] = [];
let levelStabilityDisplay: number | null = null;
let levelHintStable: boolean | null = null;
let lastSample: MotionSample | null = null;
let lastT = 0;
const renderBudget = new RenderBudget();
let renderElapsed = 0;
let fpsWindowStart = 0;
let fpsFrames = 0;
let flash = 0;
let reportedSpills = 0;
let smoothed: Tilt = { x: 0, y: 0 };
let runStart = 0;
let runElapsed = 0;
let maxTiltDeg = 0;
const lp = new LowPassTilt(0.22);

/** 데스크톱·권한 거부 시 마우스/터치로 기울기를 흉내낸다. */
let pointerTilt: Tilt | null = null;
let sensorReady = false;
let motionActionPending = false;

// 합성 입력과 자동 시작은 개발 서버에서만 사용합니다.
const params = new URLSearchParams(import.meta.env.DEV ? location.search : '');
const forcedTilt: Tilt | null = import.meta.env.DEV && params.has('tx')
  ? { x: Number(params.get('tx')), y: Number(params.get('ty') ?? 0) }
  : null;
// 검증용: ?flip=1 이면 뒤집힌 상태를 강제한다.
if (import.meta.env.DEV && forcedTilt && params.has('flip')) forcedTilt.overturned = true;

function must<T extends Element>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`${sel} 를 찾을 수 없습니다`);
  return el;
}

function context2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const g = c.getContext('2d');
  if (!g) throw new Error('2d context 를 만들 수 없습니다');
  return g;
}

function fillRatio(): number {
  return Number(elFill.value) / 100;
}

function resize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  sceneWidth = rect.width;
  sceneHeight = rect.height;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  gaugeWidth = gaugeCanvas.clientWidth || 88;
  gaugeHeight = gaugeCanvas.clientHeight || 88;
  gaugeCanvas.width = Math.round(gaugeWidth * dpr);
  gaugeCanvas.height = Math.round(gaugeHeight * dpr);
  gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  levelDialSize = levelDial.clientWidth || 128;
  levelDial.width = Math.round(levelDialSize * dpr);
  levelDial.height = Math.round(levelDialSize * dpr);
  lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderer3d?.resize(rect.width, rect.height);
  renderBudget.invalidate();
}

async function selectRenderMode(): Promise<void> {
  const request = ++renderRequest;
  const selected = renderMode.value;
  if (selected === '3d') {
    renderStatus.textContent = '3D 화면을 준비하고 있습니다…';
    try {
      const { CupRenderer3D } = await import('./render-3d.ts');
      if (request !== renderRequest) return;
      renderer3d ??= new CupRenderer3D(canvas3d, () => renderBudget.invalidate());
      applyRenderPreferences();
      resize();
      activeRenderMode = '3d';
      canvas3d.hidden = false;
      cameraOptions.hidden = qualityOptions.hidden = false;
      graphicsNotice.hidden = true;
      renderStatus.textContent = '컵 안의 수면과 흘러내리는 물을 입체로 봅니다.';
    } catch (error) {
      if (request !== renderRequest) return;
      platform.recordDiagnostic('graphics.init', error);
      fallbackTo2d('이 환경에서는 3D 화면을 열 수 없어 2D로 표시합니다.');
    }
  } else {
    activeRenderMode = '2d';
    canvas3d.hidden = true;
    cameraOptions.hidden = qualityOptions.hidden = true;
    resize();
    renderStatus.textContent = '기존 종이컵 단면으로 봅니다.';
  }
  preferences.renderMode = renderMode.value as RenderMode;
  syncCanvasAccessibility(mode === 'running');
  renderBudget.invalidate();
  persistPreferences();
}

function fallbackTo2d(message: string): void {
  renderBudget.invalidate();
  renderRequest++;
  activeRenderMode = '2d';
  canvas3d.hidden = true;
  cameraOptions.hidden = qualityOptions.hidden = true;
  renderMode.value = '2d';
  renderStatus.textContent = message;
  preferences.renderMode = '2d';
  graphicsNotice.textContent = message;
  graphicsNotice.hidden = false;
  pulseElement(graphicsNotice, 'is-entering', 320);
  syncCanvasAccessibility(mode === 'running');
  persistPreferences();
  renderer3d?.dispose();
  renderer3d = null;
  resize();
}

canvas3d.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  platform.recordDiagnostic('graphics.context');
  fallbackTo2d('3D 그래픽 연결이 끊겨 2D로 전환했습니다. 다시 3D를 선택할 수 있습니다.');
});
renderMode.onChange((value) => {
  preferences.renderMode = value as RenderMode;
  void selectRenderMode();
});
must<HTMLButtonElement>('#btnResetView').addEventListener('click', (e) => {
  renderer3d?.resetView();
  pulseElement(e.currentTarget as HTMLElement, 'is-confirmed', 560);
});

function persistPreferences(): void {
  let saved = false;
  try { saved = savePreferences(localStorage, preferences); } catch { /* 저장소 접근 자체가 막힐 수 있습니다. */ }
  if (!saved) platform.recordDiagnostic('storage.preferences');
  saveStatus.textContent = saved ? `${platform.storageTargetLabel}에 자동 저장됩니다.` : '설정을 저장할 수 없어 이 화면에서만 적용됩니다.';
}

function applyTheme(): void {
  const nextResolved = resolveTheme(preferences.theme, Boolean(systemLightQuery?.matches));
  if (appliedThemeMode === preferences.theme && appliedResolvedTheme === nextResolved) return;
  appliedThemeMode = preferences.theme;
  appliedResolvedTheme = nextResolved;
  resolvedTheme = nextResolved;
  document.documentElement.dataset.theme = resolvedTheme;
  document.documentElement.style.colorScheme = resolvedTheme;
  const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = resolvedTheme === 'light' ? '#f4f1ea' : '#08090c';
  const nextHint = preferences.theme === 'dark'
    ? '어두운 화면을 기본으로 사용합니다.'
    : preferences.theme === 'light'
      ? '밝은 화면을 사용합니다.'
      : resolvedTheme === 'light'
        ? '기기 설정에 맞춰 밝은 화면을 사용합니다.'
        : '기기 설정에 맞춰 어두운 화면을 사용합니다.';
  if (themeHint.textContent !== nextHint) themeHint.textContent = nextHint;
  renderer3d?.setTheme(resolvedTheme);
  platform.setTheme(resolvedTheme);
  renderBudget.invalidate();
}

function applyRenderPreferences(): void {
  renderer3d?.setQuality(preferences.quality);
  renderer3d?.setCameraLocked(preferences.cameraLocked);
  renderer3d?.setTheme(resolvedTheme);
  renderBudget.invalidate();
}

function syncWaterControls(): void {
  elFill.value = String(preferences.fill);
  elFill.setAttribute('aria-valuetext', `${preferences.fill}%`);
  const min = Number(elFill.min) || 30;
  const max = Number(elFill.max) || 92;
  const pct = max > min ? Math.max(0, Math.min(100, ((preferences.fill - min) / (max - min)) * 100)) : 0;
  elFill.style.setProperty('--fill-pct', `${pct}%`);
  elFillLabel.textContent = `${preferences.fill}%`;
  elKeepFill.checked = preferences.keepFill;
  for (const summary of document.querySelectorAll<HTMLElement>('[data-water-summary]')) {
    summary.textContent = `${preferences.fill}% · ${preferences.keepFill ? '높이 유지' : '소진 시 종료'}`;
  }
}

function syncPreferences(): void {
  themeMode.value = preferences.theme;
  renderMode.value = preferences.renderMode;
  qualityControl.value = preferences.quality;
  frameLimitControl.value = String(preferences.frameLimit);
  must<HTMLInputElement>('#cameraLock').checked = preferences.cameraLocked;
  must<HTMLInputElement>('#showGauge').checked = preferences.showGauge;
  must<HTMLInputElement>('#showFps').checked = preferences.showFps;
  elFps.hidden = !preferences.showFps;
  if (!preferences.showFps) { fpsWindowStart = 0; fpsFrames = 0; elFps.textContent = '-- fps'; }
  must<HTMLInputElement>('#sound').checked = preferences.sound;
  must<HTMLButtonElement>('#btnTestSound').disabled = !preferences.sound;
  const vibrationInput = must<HTMLInputElement>('#vibration');
  const vibrationAvailable = platform.supportsVibration();
  vibrationInput.checked = preferences.vibration && vibrationAvailable;
  vibrationInput.disabled = !vibrationAvailable;
  must<HTMLElement>('#vibrationHint').textContent = vibrationAvailable
    ? '물이 넘칠 때 진동으로 알려줍니다.' : '이 브라우저는 진동을 지원하지 않습니다.';
  syncWaterControls();
  applyTheme();
}

function openSettings(invoker: HTMLElement, section: SettingsSection = 'general'): void {
  if (settingsModal.open || mode === 'leveling') return;
  runToast.hide();
  settingsReturnFocus = invoker;
  settingsOpenedAt ??= mode === 'running' ? performance.now() : null;
  must<HTMLElement>('#settingsPauseHint').textContent = mode === 'running'
    ? '측정을 잠시 멈췄습니다. 설정을 닫으면 이어집니다.' : '화면과 알림은 바로 적용됩니다.';
  must<HTMLButtonElement>('#btnDoneSettings').textContent = mode === 'running' ? '닫고 계속하기' : '닫기';
  must<HTMLElement>('#applyFillRow').hidden = mode !== 'running';
  must<HTMLButtonElement>('#btnApplyFill').hidden = mode !== 'running';
  applyFillStatus.textContent = '';
  if (mode === 'running') setState('설정 중 · 일시 정지');
  if (section === 'privacy') {
    const policyDetails = document.querySelector<HTMLDetailsElement>('#privacyPolicy');
    if (policyDetails) policyDetails.open = true;
  }
  const heading = section === 'water'
    ? must<HTMLElement>('#waterTitle')
    : section === 'privacy'
      ? (document.querySelector<HTMLElement>('#privacySummary') ?? must<HTMLElement>('#settingsTitle'))
      : must<HTMLElement>('#settingsTitle');
  settingsModal.show(heading);
  syncAppState();
  if (section !== 'general') heading.scrollIntoView({ block: 'start' });
  else must<HTMLElement>('.settings-content').scrollTop = 0;
}

const titleSettingsButton = must<HTMLButtonElement>('#btnTitleSettings');
settingsButton.addEventListener('click', () => openSettings(settingsButton));
titleSettingsButton.addEventListener('click', () => openSettings(titleSettingsButton));
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-open-water]')) {
  button.addEventListener('click', () => openSettings(button, 'water'));
}
must<HTMLButtonElement>('#btnDoneSettings').addEventListener('click', () => settingsModal.close());
settingsDialog.addEventListener('close', () => {
  renderBudget.invalidate();
  if (settingsOpenedAt !== null && mode === 'running') {
    runStart += performance.now() - settingsOpenedAt;
    setState('주행 중');
  }
  settingsOpenedAt = null;
  lastT = performance.now();
  syncAppState();
  settingsReturnFocus?.focus();
  settingsReturnFocus = null;
});
// 패널 안에서 시작한 드래그가 배경에서 끝나도 닫지 않습니다.
let backdropPressed = false;
settingsDialog.addEventListener('pointerdown', e => {
  const rect = settingsDialog.getBoundingClientRect();
  backdropPressed = e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
});
settingsDialog.addEventListener('click', e => {
  const rect = settingsDialog.getBoundingClientRect();
  if (backdropPressed && (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)) settingsModal.close();
  backdropPressed = false;
});

themeMode.onChange((value) => {
  preferences.theme = value as ThemeMode;
  applyTheme();
  persistPreferences();
});
if (systemLightQuery) {
  const onSystemThemeChange = (): void => {
    if (preferences.theme === 'system') applyTheme();
  };
  if (typeof systemLightQuery.addEventListener === 'function') {
    systemLightQuery.addEventListener('change', onSystemThemeChange);
  } else if (typeof systemLightQuery.addListener === 'function') {
    systemLightQuery.addListener(onSystemThemeChange);
  }
}
qualityControl.onChange((value) => {
  preferences.quality = value as Quality;
  applyRenderPreferences();
  persistPreferences();
});
frameLimitControl.onChange((raw) => {
  const value = Number(raw);
  preferences.frameLimit = (value === 30 || value === 60 || value === 0 ? value : 60) as FrameLimit;
  renderBudget.invalidate();
  persistPreferences();
});
for (const [id, key] of [['cameraLock', 'cameraLocked'], ['showGauge', 'showGauge'], ['showFps', 'showFps'], ['sound', 'sound'], ['vibration', 'vibration']] as const) {
  must<HTMLInputElement>(`#${id}`).addEventListener('change', e => {
    preferences[key] = (e.currentTarget as HTMLInputElement).checked;
    if (key === 'sound' && preferences.sound) initAudio();
    if (key === 'vibration' && !preferences.vibration) platform.vibrate(0);
    applyRenderPreferences();
    syncPreferences();
    persistPreferences();
  });
}
must<HTMLButtonElement>('#btnTestSound').addEventListener('click', (e) => {
  if (preferences.sound) {
    initAudio();
    playSpill();
    pulseElement(e.currentTarget as HTMLElement, 'is-confirmed', 560);
  }
});
elKeepFill.addEventListener('change', () => {
  preferences.keepFill = elKeepFill.checked;
  cup.setKeepFill(preferences.keepFill);
  renderBudget.invalidate();
  syncPreferences();
  persistPreferences();
});
must<HTMLButtonElement>('#btnApplyFill').addEventListener('click', (e) => {
  renderBudget.invalidate();
  cup.setKeepFill(preferences.keepFill);
  cup.setFill(fillRatio());
  elWater.textContent = `${Math.round(cup.fill * 100)}%`;
  applyFillStatus.textContent = `현재 물 높이를 ${preferences.fill}%로 바꿨습니다. 넘침 기록은 이어집니다.`;
  pulseElement(e.currentTarget as HTMLElement, 'is-confirmed', 560);
  pulseElement(applyFillStatus, 'is-status-flash', 650);
  pulseElement(elWater, 'is-value-pop', 420);
});
must<HTMLButtonElement>('#btnResetPreferences').addEventListener('click', () => {
  preferences = resetPresentation(preferences);
  syncPreferences();
  applyRenderPreferences();
  renderer3d?.resetView();
  if (preferences.sound) initAudio();
  void selectRenderMode();
  pulseElement(saveStatus, 'is-status-flash', 650);
});

function sceneSize(): { w: number; h: number } {
  if (sceneWidth > 0 && sceneHeight > 0) return { w: sceneWidth, h: sceneHeight };
  const rect = canvas.getBoundingClientRect();
  return { w: rect.width, h: rect.height };
}

function announce(message: string): void {
  liveAnnouncer.textContent = '';
  requestAnimationFrame(() => {
    liveAnnouncer.textContent = message;
  });
}

function syncCanvasAccessibility(measuring: boolean): void {
  const show3d = measuring && activeRenderMode === '3d';
  const show2d = measuring && activeRenderMode === '2d';
  canvas.setAttribute('aria-hidden', String(!show2d));
  canvas3d.toggleAttribute('inert', !show3d);
  canvas3d.removeAttribute('tabindex');
  // inert 미지원 브라우저에서도 카드 뒤의 캔버스를 접근성 트리에서 제외합니다.
  if (!('inert' in HTMLElement.prototype) || !show3d) canvas3d.setAttribute('aria-hidden', String(!show3d));
  else canvas3d.removeAttribute('aria-hidden');
}

function showCard(name: keyof typeof cards | null, focusTarget?: HTMLElement): void {
  renderBudget.invalidate();
  const measuring = name === null;
  for (const [k, el] of Object.entries(cards)) {
    el.hidden = k !== name;
  }
  elOverlay.classList.toggle('hidden', measuring);
  elBtnStop.hidden = !measuring;
  waterShortcut.hidden = !measuring;
  settingsButton.hidden = name === 'intro';
  settingsButton.disabled = name === 'level';
  syncCanvasAccessibility(measuring);
  if (measuring) {
    hud.removeAttribute('aria-hidden');
    footerBar.removeAttribute('aria-hidden');
  }
  focusTarget?.focus();
  if (!measuring) {
    hud.setAttribute('aria-hidden', 'true');
    footerBar.setAttribute('aria-hidden', 'true');
  }
  if (name) pulseElement(cards[name], 'is-entering', name === 'result' ? 520 : 340);
  syncAppState();
}

function syncAppState(): void {
  appEl.dataset.mode = mode;
  appEl.dataset.state = settingsModal.visible
    ? 'paused'
    : mode === 'running' && elState.textContent === '센서 응답 대기 중'
      ? 'stalled'
      : 'active';
}

function setState(text: string): void {
  elState.textContent = text;
  syncAppState();
}

function setLevelHint(text: string): void {
  if (elLevelHint.textContent !== text) elLevelHint.textContent = text;
}

function fmtClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// --- 세션 절차 ---

function beginLeveling(): void {
  if (mode !== 'idle' && mode !== 'stopped') return;
  runToast.hide();
  levelReturnCard = mode === 'stopped' ? 'result' : 'intro';
  mode = 'leveling';
  levelStart = performance.now();
  levelSamples = [];
  levelStabilityDisplay = null;
  levelHintStable = null;
  calibration = null;
  lastSample = null;
  pointerTilt = null;
  lp.reset();
  setState('기준 설정 중');
  elStability.textContent = '—';
  elCountdown.textContent = `${(LEVEL_MS / 1000).toFixed(1)}s`;
  elProgress.style.width = '0%';
  setLevelHint(sensorReady ? '측정 중…' : '센서 없이 체험 모드로 진행합니다');
  drawLevelDial(lctx, levelDialSize, 0, resolvedTheme);
  showCard('level', must<HTMLElement>('#levelTitle'));
}

function failLeveling(message: string): void {
  levelSamples = [];
  mode = levelReturnCard === 'result' ? 'stopped' : 'idle';
  must<HTMLElement>(`#${cards[levelReturnCard].id} [data-motion-status]`).textContent = message;
  setState('기준 설정 실패');
  const retry = levelReturnCard === 'result' ? '#btnAgain' : '#btnTitleStart';
  showCard(levelReturnCard, must<HTMLElement>(retry));
}

function finishLeveling(): void {
  if (platform.requiresRealMotion && levelSamples.length < 5) {
    platform.recordDiagnostic('sensor.samples');
    failLeveling('움직임 센서가 응답하지 않습니다. 다시 시작해 주세요.');
    return;
  }
  let cal: Calibration;
  if (levelSamples.length >= 5) {
    try {
      cal = calibrate(levelSamples);
    } catch (error) {
      platform.recordDiagnostic('calibration.invalid', error);
      failLeveling('기준을 잡지 못했습니다. 기기를 움직이지 말고 다시 시작해 주세요.');
      return;
    }
  } else {
    // 센서가 없으면 표준 자세를 기준으로 둔다.
    cal = calibrate([{ acc: { x: 0, y: 0, z: GRAVITY }, t: 0 }]);
  }
  levelSamples = [];
  beginRunning(cal);
}

function beginRunning(cal: Calibration): void {
  calibration = cal;
  cup = new Cup({ fill: fillRatio(), keepFill: elKeepFill.checked });
  lp.reset();
  flash = 0;
  mode = 'running';
  runStart = performance.now();
  runElapsed = 0;
  maxTiltDeg = 0;
  reportedSpills = 0;
  elSpills.textContent = '0';
  elClock.textContent = '0:00';
  setState('주행 중');
  showCard(null, elState);
  platform.setMeasuring(true);
  runToast.show('측정을 시작합니다');
  announce('측정을 시작합니다.');
  if (preferences.sound) { initAudio(); playStart(); }
}

function updateResultBadge(spills: number): void {
  const badge = must<HTMLElement>('#resultBadge');
  const spillCell = must<HTMLElement>('#resultSpillCell');
  const clean = spills === 0;
  badge.textContent = clean ? '완벽한 주행' : `넘침 ${spills}회`;
  badge.classList.toggle('is-clean', clean);
  badge.classList.toggle('is-spilled', !clean);
  spillCell.classList.toggle('is-clean', clean);
  spillCell.classList.toggle('is-spilled', !clean);
}

function stopRunning(reason: string = '종료'): void {
  if (mode !== 'running') return;
  runToast.hide();
  if (!platform.tracksSensorStall) runElapsed = performance.now() - runStart;
  mode = 'stopped';
  calibration = null;
  platform.setMeasuring(false);
  setState(reason);
  must<HTMLElement>('#resSpills').textContent = String(cup.spills);
  must<HTMLElement>('#resTime').textContent = fmtClock(runElapsed);
  must<HTMLElement>('#resMaxTilt').textContent = `${maxTiltDeg.toFixed(1)}°`;
  const cups = cup.spilledVolume.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
  must<HTMLElement>('#resSpilled').textContent = `${cups}컵`;
  updateResultBadge(cup.spills);
  showCard('result', must<HTMLElement>('#resultTitle'));
  announce(`측정을 종료했습니다. 넘침 ${cup.spills}회.`);
}

function resetAll(): void {
  runToast.hide();
  cup = new Cup({ fill: fillRatio(), keepFill: elKeepFill.checked });
  mode = 'idle';
  smoothed = { x: 0, y: 0 };
  lp.reset();
  reportedSpills = 0;
  runElapsed = 0;
  maxTiltDeg = 0;
  flash = 0;
  elSpills.textContent = '0';
  elClock.textContent = '0:00';
  elWater.textContent = `${Math.round(cup.fill * 100)}%`;
  setState('대기');
  showCard('intro', must<HTMLElement>('#introTitle'));
}

// --- 샘플 처리 ---

function tiltFromSensor(): Tilt {
  if (forcedTilt) return forcedTilt;
  if (sensorReady && calibration && lastSample) {
    return sensorTiltToScene(tiltFrom(calibration, lastSample));
  }
  if (pointerTilt) return pointerTilt;
  return { x: 0, y: 0 };
}

function onSpill(): void {
  if (preferences.sound) playSpill();
  if (preferences.vibration) platform.vibrate([40, 60, 40]);
  flash = 1;
  pulseElement(spillsStat, 'is-spill-hit', 460);
  pulseElement(hudChip, 'is-spill-alert', 480);
  announce(`물이 넘쳤습니다. 누적 ${cup.spills}회.`);
}

// --- 프레임 ---

function frame(t: number): void {
  const waitingForMotion = platform.tracksSensorStall && mode === 'running' &&
    (!lastSample || t - lastSample.t > 350);
  const paused = document.hidden || settingsModal.visible || waitingForMotion || mode === 'idle' || mode === 'stopped';
  const frameGap = lastT === 0 ? 16.7 : Math.max(0, t - lastT);
  const dt = paused ? 0 : Math.min(frameGap, 50);
  animationTime += dt;
  renderElapsed += dt;
  lastT = t;

  if (platform.tracksSensorStall && mode === 'running') {
    const status = waitingForMotion ? '센서 응답 대기 중' : '주행 중';
    if (elState.textContent !== status) setState(status);
  }

  if (!paused) {
    if (mode === 'leveling') {
      const elapsed = t - levelStart;
      const p = Math.min(elapsed / LEVEL_MS, 1);
      elProgress.style.width = `${p * 100}%`;
      elCountdown.textContent = `${Math.max(0, (LEVEL_MS - elapsed) / 1000).toFixed(1)}s`;

      if (!sensorReady) {
        elStability.textContent = '100%';
        drawLevelDial(lctx, levelDialSize, 1, resolvedTheme);
      } else {
        const rawStab = measureStability(levelSamples);
        if (rawStab === null) {
          levelHintStable = null;
          elStability.textContent = '—';
          drawLevelDial(lctx, levelDialSize, 0, resolvedTheme);
          setLevelHint(
            !platform.requiresRealMotion && elapsed >= 400
              ? '센서 응답이 없어 기본 자세로 준비하고 있습니다…'
              : '센서 신호를 확인하고 있습니다…',
          );
        } else {
          const alpha = 1 - Math.pow(1 - 0.28, Math.max(dt, 1) / 16.7);
          levelStabilityDisplay = levelStabilityDisplay === null
            ? rawStab
            : levelStabilityDisplay + (rawStab - levelStabilityDisplay) * alpha;
          const shown = levelStabilityDisplay;
          elStability.textContent = `${Math.round(shown * 100)}%`;
          drawLevelDial(lctx, levelDialSize, shown, resolvedTheme);
          if (levelHintStable === null) levelHintStable = shown > 0.8;
          else if (levelHintStable && shown <= 0.74) levelHintStable = false;
          else if (!levelHintStable && shown >= 0.82) levelHintStable = true;
          setLevelHint(
            levelHintStable ? '좋습니다. 그대로 유지하세요' : '차가 흔들리고 있습니다. 정지 상태를 유지하세요',
          );
        }
      }

      smoothed = lp.push({ x: 0, y: 0 });
      if (elapsed >= LEVEL_MS) finishLeveling();
    } else if (mode === 'running') {
      smoothed = lp.push(tiltFromSensor());
      runElapsed = platform.tracksSensorStall ? runElapsed + frameGap : t - runStart;
      const clock = fmtClock(runElapsed);
      if (elClock.textContent !== clock) elClock.textContent = clock;
      // 뒤집힘은 기울기 수치가 0 으로 나오므로 각도 표시를 따로 둔다.
      const deg = smoothed.overturned
        ? 90
        : (Math.atan(Math.hypot(smoothed.x, smoothed.y)) * 180) / Math.PI;
      if (deg > maxTiltDeg) maxTiltDeg = deg;
    } else {
      smoothed = lp.push({ x: 0, y: 0 });
    }
  }

  // 입력의 크기·게이지는 유지하고, 3D에서는 시점의 수평 방향만 맞춥니다.
  const sceneTilt = activeRenderMode === '3d' && renderer3d
    ? rotateTiltByYaw(smoothed, renderer3d.viewAzimuth)
    : smoothed;
  if (!paused) cup.step(sceneTilt, dt);

  const water = `${Math.round(cup.fill * 100)}%`;
  if (elWater.textContent !== water) elWater.textContent = water;

  if (cup.spills > reportedSpills) {
    reportedSpills = cup.spills;
    elSpills.textContent = String(cup.spills);
    if (mode === 'running' && !paused) onSpill();
  }

  // 물을 다 쏟으면 주행을 끝낸다.
  if (mode === 'running' && !paused && cup.drained) {
    stopRunning('물을 다 쏟았습니다');
  }

  if (flash > 0) flash = Math.max(0, flash - dt / 420);

  if (paused) {
    fpsWindowStart = 0;
    fpsFrames = 0;
  }

  // 물리는 매 프레임 갱신하고 표시 주기만 선택한 프레임 제한에 맞춥니다.
  const draw = !document.hidden && renderBudget.shouldRender(t, !paused, preferences.frameLimit);
  if (!draw) { requestAnimationFrame(frame); return; }
  if (preferences.showFps && !paused) {
    if (fpsWindowStart === 0) {
      fpsWindowStart = t;
      fpsFrames = 0;
    } else {
      fpsFrames++;
      const fpsElapsed = t - fpsWindowStart;
      if (fpsElapsed >= 500) {
        elFps.textContent = `${Math.round(fpsFrames * 1000 / fpsElapsed)} fps`;
        fpsWindowStart = t;
        fpsFrames = 0;
      }
    }
  }
  if (activeRenderMode === '3d' && renderer3d) {
    try {
      renderer3d.render(cup, renderElapsed, animationTime, sceneTilt);
    } catch (error) {
      platform.recordDiagnostic('graphics.render', error);
      fallbackTo2d('3D 화면을 표시하지 못해 2D로 전환했습니다.');
    }
  }
  if (activeRenderMode === '2d') {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { w, h } = sceneSize();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScene({ ctx, w, h, cup, tilt: smoothed, flash, running: mode === 'running', now: animationTime, theme: resolvedTheme });
  }
  renderElapsed = 0;

  if (mode === 'running' && preferences.showGauge) {
    gaugeCanvas.style.opacity = '1';
    gctx.save();
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    gctx.clearRect(0, 0, gaugeCanvas.width, gaugeCanvas.height);
    gctx.restore();
    drawGauge(
      gctx,
      gaugeWidth / 2,
      gaugeHeight / 2,
      Math.max(0, Math.min(gaugeWidth, gaugeHeight) / 2 - GAUGE_PADDING),
      smoothed,
      resolvedTheme,
    );
  } else {
    gaugeCanvas.style.opacity = '0';
  }

  requestAnimationFrame(frame);
}

// --- 입력 ---

function updatePointerTilt(e: PointerEvent): void {
  if (sensorReady) return;
  const rect = canvas.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  pointerTilt = {
    x: ((e.clientX - cx) / rect.width) * 2.2,
    y: ((e.clientY - cy) / rect.height) * 2.2,
  };
}

// 3D 드래그는 카메라 전용입니다. 체험용 물 기울기는 방향키로 조작합니다.
canvas.addEventListener('pointermove', (e) => {
  if (settingsModal.visible || mode !== 'running' || activeRenderMode !== '2d') return;
  updatePointerTilt(e);
});
canvas.addEventListener('pointerleave', () => {
  if (!sensorReady) pointerTilt = null;
});

window.addEventListener('keydown', (e) => {
  if (settingsModal.visible || mode !== 'running' || sensorReady) return;
  if (e.target instanceof HTMLElement && e.target.closest('input, select, button, summary')) return;
  const step = 0.12;
  const cur = pointerTilt ?? { x: 0, y: 0 };
  if (e.key === 'ArrowLeft') pointerTilt = { x: cur.x - step, y: cur.y };
  else if (e.key === 'ArrowRight') pointerTilt = { x: cur.x + step, y: cur.y };
  else if (e.key === 'ArrowUp') pointerTilt = { x: cur.x, y: cur.y - step };
  else if (e.key === 'ArrowDown') pointerTilt = { x: cur.x, y: cur.y + step };
  else if (e.key === ' ') pointerTilt = { x: 0, y: 0 };
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(e.key)) e.preventDefault();
});

// 센서는 시작 전부터 구독해야 기준 설정에서 샘플을 모을 수 있다.
if (platform.isMotionSupported()) {
  platform.subscribeMotion((acc, t) => {
    lastSample = { acc, t };
    if (mode === 'leveling' && levelSamples.length < 400) {
      levelSamples.push({ acc, t });
    }
  });
}

document.addEventListener('visibilitychange', () => {
  lastT = 0;
  renderElapsed = 0;
  renderBudget.invalidate();
  if (document.hidden) {
    if (platform.tracksSensorStall) lastSample = null;
    lp.reset();
  }
  if (mode === 'leveling') {
    levelSamples = [];
    levelStabilityDisplay = null;
    levelHintStable = null;
    levelStart = performance.now();
  }
});

// --- 버튼 ---

function withMotion(buttonId: string, action: () => void): void {
  const button = must<HTMLButtonElement>(`#${buttonId}`);
  if (motionActionPending) return;
  if (preferences.sound) initAudio();
  if (!platform.isMotionSupported() || (!platform.requiresRealMotion && sensorReady)) {
    action();
    return;
  }

  motionActionPending = true;
  void platform.requestMotionPermission().then((ready) => {
    sensorReady = ready;
    if (document.hidden || settingsModal.visible || !button.getClientRects().length) return;
    const status = button.closest('.card')?.querySelector<HTMLElement>('[data-motion-status]') ?? elNotice;
    if (platform.requiresRealMotion) {
      status.textContent = ready ? '' : '움직임 센서를 사용할 수 없습니다. 다시 시도해 주세요.';
      if (!ready) return;
    } else {
      status.textContent = ready ? '' : '센서 권한이 없어 마우스·방향키 체험 모드로 진행합니다';
    }
    action();
  }).finally(() => { motionActionPending = false; });
}

for (const id of ['btnTitleStart', 'btnAgain']) {
  must<HTMLButtonElement>(`#${id}`).addEventListener('click', () => {
    withMotion(id, beginLeveling);
  });
}

must<HTMLButtonElement>('#btnReset').addEventListener('click', () => {
  resetAll();
});
elBtnStop.addEventListener('click', () => {
  stopRunning();
});

elFill.addEventListener('input', () => {
  renderBudget.invalidate();
  preferences.fill = Number(elFill.value);
  if (mode !== 'running') cup.setFill(fillRatio());
  syncWaterControls();
  persistPreferences();
});

const startFillScrub = (): void => elFillLabel.classList.add('is-scrubbing');
const endFillScrub = (): void => elFillLabel.classList.remove('is-scrubbing');
elFill.addEventListener('pointerdown', startFillScrub);
elFill.addEventListener('touchstart', startFillScrub, { passive: true });
elFill.addEventListener('pointerup', endFillScrub);
elFill.addEventListener('pointercancel', endFillScrub);
elFill.addEventListener('touchend', endFillScrub);
elFill.addEventListener('blur', endFillScrub);

window.addEventListener('resize', resize);

resize();
initUiFeedback();
platform.initUi({
  openSettings,
  closeSettings() {
    if (!settingsModal.visible) return false;
    if (settingsModal.open) settingsModal.close();
    return true;
  },
  isSettingsOpen: () => settingsModal.visible,
});
syncPreferences();
must<HTMLElement>('#appVersion').textContent = `v${__APP_VERSION__}`;
void platform.getVersionLabel(__APP_VERSION__).then((label) => {
  must<HTMLElement>('#appVersion').textContent = label;
}).catch(() => {});
void selectRenderMode();
elFillLabel.textContent = `${Math.round(Number(elFill.value))}%`;
setState('대기');
showCard('intro');
requestAnimationFrame(frame);

// --- 검증용 경로 (헤드리스 확인용, 실제 흐름에는 영향 없음) ---

if (import.meta.env.DEV && params.has('card')) {
  const c = params.get('card');
  if (c === 'level' || c === 'result' || c === 'intro') {
    showCard(c);
    if (c === 'level') {
      elProgress.style.width = '62%';
      elStability.textContent = '94%';
      elCountdown.textContent = '0.6s';
      drawLevelDial(lctx, levelDialSize, 0.94, resolvedTheme);
    } else if (c === 'result') {
      must<HTMLElement>('#resSpills').textContent = '3';
      must<HTMLElement>('#resTime').textContent = '12:40';
      must<HTMLElement>('#resMaxTilt').textContent = '18.4°';
      must<HTMLElement>('#resSpilled').textContent = '0.45컵';
      updateResultBadge(3);
    }
  }
}

if (import.meta.env.DEV && params.has('auto')) {
  if (params.has('keep')) cup = new Cup({ fill: fillRatio(), keepFill: true });
  calibration = calibrate([{ acc: { x: 0, y: 0, z: GRAVITY }, t: 0 }]);
  mode = 'running';
  runStart = performance.now();
  showCard(null);
  setState('주행 중');

  if (params.has('warm')) {
    const steps = Number(params.get('warm') || 180);
    const t = forcedTilt ?? { x: 0, y: 0 };
    smoothed = t;
    for (let k = 0; k < steps; k++) cup.step(t, 16.7);
    reportedSpills = cup.spills;
    elSpills.textContent = String(cup.spills);
    flash = cup.overflowIntensity > 0 ? 1 : 0;
  }
}
