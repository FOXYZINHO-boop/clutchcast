export interface AppSettings {
  sfxVolume: number;
  defaultSpeed: 1 | 2 | 4 | 8;
  defaultReplayMode: 'full' | 'highlights';
  hideTinyChats: boolean;
  minimumTurns: 1 | 2 | 3;
  liveSound: boolean;
  liveDesktop: boolean;
}

export const DEFAULT_SETTINGS: Readonly<AppSettings> = {
  sfxVolume: 100,
  defaultSpeed: 2,
  defaultReplayMode: 'full',
  hideTinyChats: true,
  minimumTurns: 2,
  liveSound: false,
  liveDesktop: false,
};

const SETTINGS_KEY = 'clutchcast:settings:v1';

export function normalizeSettings(value: unknown): AppSettings {
  const input: Partial<Record<keyof AppSettings, unknown>> =
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const {
    sfxVolume,
    defaultSpeed,
    defaultReplayMode,
    hideTinyChats,
    minimumTurns,
    liveSound,
    liveDesktop,
  } = input;
  return {
    sfxVolume:
      typeof sfxVolume === 'number' && Number.isFinite(sfxVolume)
        ? Math.round(Math.max(0, Math.min(100, sfxVolume)))
        : DEFAULT_SETTINGS.sfxVolume,
    defaultSpeed:
      defaultSpeed === 1 || defaultSpeed === 2 || defaultSpeed === 4 || defaultSpeed === 8
        ? defaultSpeed
        : DEFAULT_SETTINGS.defaultSpeed,
    defaultReplayMode:
      defaultReplayMode === 'highlights' ? 'highlights' : DEFAULT_SETTINGS.defaultReplayMode,
    hideTinyChats:
      typeof hideTinyChats === 'boolean' ? hideTinyChats : DEFAULT_SETTINGS.hideTinyChats,
    minimumTurns:
      minimumTurns === 1 || minimumTurns === 2 || minimumTurns === 3
        ? minimumTurns
        : DEFAULT_SETTINGS.minimumTurns,
    liveSound: liveSound === true,
    liveDesktop: liveDesktop === true,
  };
}

export function loadSettings(): AppSettings {
  try {
    const raw = globalThis.localStorage?.getItem(SETTINGS_KEY);
    return normalizeSettings(raw ? JSON.parse(raw) : undefined);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): AppSettings {
  const checked = normalizeSettings(settings);
  try {
    globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(checked));
  } catch {
    // Restricted storage still allows settings to apply to the current tab.
  }
  return checked;
}
