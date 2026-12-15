import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PREFERENCES, PREFERENCES_KEY, loadPreferences, parsePreferences, qualityPixelRatio, resetPresentation, resolveTheme, savePreferences } from '../src/preferences.ts';

test('저장된 선택값을 복원하고 꺼진 알림도 유지한다', () => {
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
  const preferences = { ...DEFAULT_PREFERENCES, renderMode: '2d' as const, quality: 'economy' as const, sound: false, vibration: false, fill: 45, keepFill: true };
  assert.equal(savePreferences(storage, preferences), true);
  assert.deepEqual(loadPreferences(storage), preferences);
});

test('기존 2D 선택을 이어받되 새 설정이 있으면 새 값을 우선한다', () => {
  assert.equal(loadPreferences({ getItem: key => key === 'papercup-render-mode' ? '2d' : null }).renderMode, '2d');
  assert.equal(loadPreferences({ getItem: key => key === PREFERENCES_KEY ? '{"renderMode":"3d"}' : '2d' }).renderMode, '3d');
});

test('손상된 저장값과 저장소 접근 실패에도 기본 설정으로 사용할 수 있다', () => {
  assert.deepEqual(loadPreferences({ getItem: () => '{broken' }), DEFAULT_PREFERENCES);
  assert.deepEqual(loadPreferences({ getItem: () => { throw new Error('blocked'); } }), DEFAULT_PREFERENCES);
  assert.equal(savePreferences({ setItem: () => { throw new Error('full'); } }, { ...DEFAULT_PREFERENCES }), false);
});

test('유효한 설정만 받아들이고 물 높이 범위와 자료형을 검증한다', () => {
  for (const value of [null, [], '3d', { fill: Infinity }, { fill: -3 }, { fill: 200 }]) {
    assert.deepEqual(parsePreferences(value), DEFAULT_PREFERENCES);
  }
  const result = parsePreferences({ sound: 'false', keepFill: 1, quality: 'ultra', fill: 41.6, extra: 'ignore' });
  assert.deepEqual(result, { ...DEFAULT_PREFERENCES, fill: 42 });
});

test('화면·알림 기본값 복원은 다음 측정의 물 설정을 보존한다', () => {
  const result = resetPresentation({ ...DEFAULT_PREFERENCES, renderMode: '2d', sound: false, cameraLocked: true, fill: 88, keepFill: true });
  assert.deepEqual(result, { ...DEFAULT_PREFERENCES, fill: 88, keepFill: true });
});

test('선명도는 해상도 상한을 적용하며 잘못된 화면 배율도 처리한다', () => {
  assert.equal(qualityPixelRatio('economy', 3), 1);
  assert.equal(qualityPixelRatio('balanced', 3), 1.4);
  assert.equal(qualityPixelRatio('high', 3), 2);
  assert.equal(qualityPixelRatio('high', 1), 1);
  assert.equal(qualityPixelRatio('high', NaN), 1);
});

test('물 높이 유지는 기본으로 켜지고 저장된 선택은 그대로 복원한다', () => {
  assert.equal(loadPreferences({ getItem: () => null }).keepFill, true);
  assert.equal(loadPreferences({ getItem: key => key === PREFERENCES_KEY ? '{"keepFill":false}' : null }).keepFill, false);
  assert.equal(loadPreferences({ getItem: key => key === PREFERENCES_KEY ? '{"keepFill":true}' : null }).keepFill, true);
  assert.equal(loadPreferences({ getItem: key => key === PREFERENCES_KEY ? '{"renderMode":"2d"}' : null }).keepFill, true);
});

test('프레임 제한은 30·60·0만 허용하며 기본값은 60이다', () => {
  assert.equal(DEFAULT_PREFERENCES.frameLimit, 60);
  assert.equal(DEFAULT_PREFERENCES.showFps, false);
  assert.equal(parsePreferences({ frameLimit: 30, showFps: true }).frameLimit, 30);
  assert.equal(parsePreferences({ frameLimit: 30, showFps: true }).showFps, true);
  assert.equal(parsePreferences({ frameLimit: 60 }).frameLimit, 60);
  assert.equal(parsePreferences({ frameLimit: 0 }).frameLimit, 0);
  assert.equal(parsePreferences({ frameLimit: 120, showFps: 'true' }).frameLimit, 60);
  assert.equal(parsePreferences({ frameLimit: 120, showFps: 'true' }).showFps, false);
  assert.equal(parsePreferences({ frameLimit: '30' }).frameLimit, 60);
  assert.equal(resetPresentation({ ...DEFAULT_PREFERENCES, frameLimit: 30, showFps: true }).frameLimit, 60);
  assert.equal(resetPresentation({ ...DEFAULT_PREFERENCES, frameLimit: 30, showFps: true }).showFps, false);
});

test('테마 기본값은 다크이며 라이트·시스템 설정을 검증하고 해석한다', () => {
  assert.equal(DEFAULT_PREFERENCES.theme, 'dark');
  assert.equal(parsePreferences({ theme: 'light' }).theme, 'light');
  assert.equal(parsePreferences({ theme: 'system' }).theme, 'system');
  assert.equal(parsePreferences({ theme: 'sepia' }).theme, 'dark');
  assert.equal(parsePreferences({ theme: 123 }).theme, 'dark');

  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
  savePreferences(storage, { ...DEFAULT_PREFERENCES, theme: 'system' });
  assert.equal(loadPreferences(storage).theme, 'system');
  assert.equal(resetPresentation({ ...DEFAULT_PREFERENCES, theme: 'light', fill: 84, keepFill: false }).theme, 'dark');
  assert.equal(resetPresentation({ ...DEFAULT_PREFERENCES, theme: 'light', fill: 84, keepFill: false }).fill, 84);

  assert.equal(resolveTheme('dark', true), 'dark');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('light', false), 'light');
  assert.equal(resolveTheme('system', true), 'light');
  assert.equal(resolveTheme('system', false), 'dark');
});
