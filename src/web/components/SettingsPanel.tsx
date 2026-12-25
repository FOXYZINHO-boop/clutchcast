import { SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { sfxEngine } from '../audio/sfx.js';
import type { AppSettings } from '../utils/settings.js';

interface SettingsPanelProps {
  settings: AppSettings;
  onChange: (settings: AppSettings) => void;
  onClose: () => void;
  liveAvailable?: boolean;
}

const selectClass =
  'rounded-sm border border-[#26354E] bg-[#0B0E14] px-3 py-1.5 text-[#F8FAFC] focus:border-[#00F0FF]';
const rowClass = 'flex items-center justify-between gap-3';
const speeds = [1, 2, 4, 8] as const;
const turns = [1, 2, 3] as const;

export function SettingsPanel({
  settings,
  onChange,
  onClose,
  liveAvailable = true,
}: SettingsPanelProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const latestSettings = useRef(settings);
  latestSettings.current = settings;
  const [notificationPending, setNotificationPending] = useState(false);
  const [notificationError, setNotificationError] = useState<string>();
  const hasDesktopNotifications = typeof Notification !== 'undefined';

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const update = (patch: Partial<AppSettings>) => {
    const next = { ...latestSettings.current, ...patch };
    latestSettings.current = next;
    onChange(next);
  };

  const toggleDesktopAlerts = async (enabled: boolean) => {
    setNotificationError(undefined);
    if (!enabled) {
      update({ liveDesktop: false });
      return;
    }
    setNotificationPending(true);
    try {
      const permission =
        Notification.permission === 'default'
          ? await Notification.requestPermission()
          : Notification.permission;
      if (!dialog.current?.open) return;
      if (permission === 'granted') {
        update({ liveDesktop: true });
      } else {
        setNotificationError('Allow notifications in your browser to enable desktop alerts.');
      }
    } catch {
      setNotificationError('Desktop notifications are unavailable.');
    } finally {
      if (dialog.current?.open) setNotificationPending(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="clutchcast-settings-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="chamfer-panel fixed inset-0 m-auto max-h-[90dvh] w-[min(92vw,32rem)] overflow-y-auto border border-[#00F0FF]/40 bg-[#121722] p-5 text-[#F8FAFC] backdrop:bg-black/75"
    >
      <header className="mb-4 flex items-center justify-between gap-3 border-b border-[#222B3C] pb-3">
        <h2
          id="clutchcast-settings-title"
          className="font-display flex items-center gap-2 font-bold tracking-widest uppercase"
        >
          <SlidersHorizontal aria-hidden="true" className="h-4 w-4 text-[#00F0FF]" />
          Settings
        </h2>
        <button
          type="button"
          aria-label="Close settings"
          onClick={onClose}
          className="text-[#8B9BB4] hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="space-y-5 text-sm">
        <label className={rowClass}>
          <span className="shrink-0">SFX Volume</span>
          <input
            type="range"
            min="0"
            max="100"
            value={settings.sfxVolume}
            onChange={(event) => update({ sfxVolume: event.currentTarget.valueAsNumber })}
            className="min-w-0 grow accent-[#00F0FF]"
          />
          <output aria-hidden="true" className="w-12 text-right text-[#00F0FF]">
            {settings.sfxVolume}%
          </output>
        </label>

        <label className={rowClass}>
          <span>Default Playback Speed</span>
          <select
            value={settings.defaultSpeed}
            onChange={(event) => {
              const next = speeds.find((speed) => String(speed) === event.target.value);
              if (next !== undefined) update({ defaultSpeed: next });
            }}
            className={selectClass}
          >
            {speeds.map((speed) => (
              <option key={speed} value={speed}>
                {speed}x
              </option>
            ))}
          </select>
        </label>

        <label className={rowClass}>
          <span>Default Replay Mode</span>
          <select
            value={settings.defaultReplayMode}
            onChange={(event) =>
              update({
                defaultReplayMode: event.target.value === 'highlights' ? 'highlights' : 'full',
              })
            }
            className={selectClass}
          >
            <option value="full">FULL</option>
            <option value="highlights">HIGHLIGHTS</option>
          </select>
        </label>

        <label className={rowClass}>
          <span>Hide tiny chats</span>
          <input
            type="checkbox"
            className="h-4 w-4 accent-[#00F0FF]"
            checked={settings.hideTinyChats}
            onChange={(event) => update({ hideTinyChats: event.target.checked })}
          />
        </label>

        <label className={rowClass}>
          <span>Minimum Turns</span>
          <select
            value={settings.minimumTurns}
            disabled={!settings.hideTinyChats}
            onChange={(event) => {
              const next = turns.find((turn) => String(turn) === event.target.value);
              if (next !== undefined) update({ minimumTurns: next });
            }}
            className={selectClass + ' disabled:opacity-50'}
          >
            {turns.map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="space-y-3 border-t border-[#222B3C] pt-3" disabled={!liveAvailable}>
          <legend className="font-display font-bold uppercase text-[#00F0FF]">Live Alerts</legend>
          <label className={rowClass}>
            <span>Play alert sounds</span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#00F0FF]"
              checked={settings.liveSound}
              onChange={(event) => {
                if (event.target.checked) sfxEngine.unlock();
                update({ liveSound: event.target.checked });
              }}
            />
          </label>
          <label className={rowClass}>
            <span>Show desktop notifications</span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#00F0FF]"
              checked={settings.liveDesktop}
              disabled={!hasDesktopNotifications || notificationPending}
              onChange={(event) => void toggleDesktopAlerts(event.target.checked)}
            />
          </label>
          {notificationError && (
            <p role="status" className="text-xs text-[#F59E0B]">
              {notificationError}
            </p>
          )}
        </fieldset>
      </div>
    </dialog>
  );
}
