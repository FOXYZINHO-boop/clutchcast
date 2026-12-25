import { afterEach, describe, expect, it, vi } from 'vitest';
import { sfxEngine } from '../src/web/audio/sfx.js';
import {
  isValidClipTrim,
  resolveExportClipRange,
  setClipTrimMarker,
} from '../src/web/utils/clipTrim.js';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  normalizeSettings,
  saveSettings,
} from '../src/web/utils/settings.js';

afterEach(() => {
  sfxEngine.setLiveAlertsEnabled(false);
  sfxEngine.release();
  sfxEngine.setVolume(100);
  sfxEngine.setMuted(false);
  vi.unstubAllGlobals();
});

describe('Clip trim', () => {
  it('preserves exact timeline timestamps between both markers', () => {
    const first = setClipTrimMarker(null, 'in', 3125.75, 10_000);
    const range = setClipTrimMarker(first, 'out', 8134.25, 10_000);
    expect(range).toEqual({ startMs: 3125.75, endMs: 8134.25 });
    expect(resolveExportClipRange({ startMs: 0, endMs: 10_000 }, 10_000, range!)).toEqual(range);
  });

  it('keeps markers ordered with at least 500 ms between them', () => {
    const first = setClipTrimMarker(null, 'out', 1000, 5000);
    expect(setClipTrimMarker(first, 'in', 3000, 5000)).toEqual({ startMs: 500, endMs: 1000 });
    expect(setClipTrimMarker(first, 'out', -100, 5000)).toEqual({ startMs: 0, endMs: 500 });
    expect(setClipTrimMarker(first, 'out', Infinity, 5000)).toBe(first);
    expect(setClipTrimMarker(null, 'in', 100, 499)).toBeNull();
  });

  it('rejects invalid explicit trims and keeps legacy export clamping for untrimmed clips', () => {
    const requested = { startMs: 4900, endMs: 5000 };
    expect(isValidClipTrim(requested, 5000)).toBe(false);
    expect(resolveExportClipRange(requested, 5000)).toEqual({ startMs: 4500, endMs: 5000 });
    expect(() => resolveExportClipRange(requested, 5000, requested)).toThrow(
      'Invalid clip trim range.',
    );
    expect(isValidClipTrim({ startMs: 0, endMs: 5001 }, 5000)).toBe(false);
  });
});

describe('Settings', () => {
  it('round trips validated settings across loads', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      setItem: (key: string, value: string) => storage.set(key, value),
      getItem: (key: string) => storage.get(key) ?? null,
    });
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    const selected = {
      ...DEFAULT_SETTINGS,
      sfxVolume: 37,
      defaultSpeed: 8,
      defaultReplayMode: 'highlights',
      hideTinyChats: false,
      minimumTurns: 3,
      liveSound: true,
      liveDesktop: true,
    } as const;
    expect(saveSettings(selected)).toEqual(selected);
    expect(loadSettings()).toEqual(selected);
  });

  it('validates each field and safely falls back with corrupt or restricted storage', () => {
    expect(
      normalizeSettings({
        sfxVolume: 220,
        defaultSpeed: '4',
        defaultReplayMode: 'forever',
        hideTinyChats: false,
        minimumTurns: 0,
        liveSound: 'on',
        liveDesktop: 1,
        unexpected: 'text',
      }),
    ).toEqual({ ...DEFAULT_SETTINGS, hideTinyChats: false });
    expect(normalizeSettings({ sfxVolume: -10 }).sfxVolume).toBe(0);
    expect(normalizeSettings({ sfxVolume: NaN }).sfxVolume).toBe(DEFAULT_SETTINGS.sfxVolume);

    vi.stubGlobal('localStorage', {
      getItem: () => '{bad',
      setItem: () => {
        throw new Error('Storage unavailable');
      },
    });
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings({ ...DEFAULT_SETTINGS, sfxVolume: 15 }).sfxVolume).toBe(15);
  });

  it('applies the output volume and restores it after mute', () => {
    const gain = { value: 1 };
    const close = vi.fn(async () => {});
    vi.stubGlobal('window', {
      AudioContext: class {
        state = 'running';
        close = close;
        createGain() {
          return { gain, connect: vi.fn() };
        }
      },
    });
    sfxEngine.setVolume(35);
    sfxEngine.unlock();
    expect(gain.value).toBe(0.35);
    sfxEngine.setMuted(true);
    sfxEngine.setVolume(45);
    expect(gain.value).toBe(0);
    sfxEngine.setMuted(false);
    expect(gain.value).toBe(0.45);
    sfxEngine.release();
    expect(close).toHaveBeenCalledOnce();
  });
  it('keeps an unlocked audio context for live alerts after leaving the player', () => {
    const close = vi.fn(async () => {});
    vi.stubGlobal('window', {
      AudioContext: class {
        state = 'running';
        close = close;
        createGain() {
          return { gain: { value: 1 }, connect: vi.fn() };
        }
      },
    });
    sfxEngine.setLiveAlertsEnabled(true);
    sfxEngine.unlock();
    sfxEngine.release();
    expect(close).not.toHaveBeenCalled();

    sfxEngine.setLiveAlertsEnabled(false);
    expect(close).toHaveBeenCalledOnce();
  });
});
