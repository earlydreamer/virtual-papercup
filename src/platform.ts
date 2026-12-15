import type { Vec3 } from './core/types.ts';
import type { ResolvedTheme } from './preferences.ts';
import { supportsVibration, vibrate } from './audio.ts';
import { isMotionSupported, requestMotionPermission, subscribeMotion } from './sensor.ts';
import type { MotionSubscription } from './sensor.ts';

export type SettingsSection = 'general' | 'water' | 'privacy';

export interface PlatformUiHooks {
  openSettings(invoker: HTMLElement, section?: SettingsSection): void;
  closeSettings(): boolean;
  isSettingsOpen(): boolean;
}

export interface PlatformAdapter {
  readonly requiresRealMotion: boolean;
  readonly tracksSensorStall: boolean;
  readonly storageTargetLabel: string;
  supportsVibration(): boolean;
  vibrate(ms: number | number[]): void;
  isMotionSupported(): boolean;
  requestMotionPermission(): Promise<boolean>;
  subscribeMotion(onSample: (acc: Vec3, t: number) => void): MotionSubscription;
  setMeasuring(active: boolean): void;
  setTheme(theme: ResolvedTheme): void;
  recordDiagnostic(code: string, error?: unknown): void;
  getVersionLabel(fallbackVersion: string): Promise<string>;
  initUi(hooks: PlatformUiHooks): void;
}

export const platform: PlatformAdapter = {
  requiresRealMotion: false,
  tracksSensorStall: false,
  storageTargetLabel: '이 브라우저',
  supportsVibration,
  vibrate,
  isMotionSupported,
  requestMotionPermission,
  subscribeMotion,
  setMeasuring() {},
  setTheme() {},
  recordDiagnostic() {},
  getVersionLabel(fallbackVersion) {
    return Promise.resolve(`v${fallbackVersion}`);
  },
  initUi() {},
};
