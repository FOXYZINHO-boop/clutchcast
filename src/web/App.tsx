import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Lock,
  Radio,
  Settings,
  Shield,
  ShieldOff,
  Trophy,
  Upload,
} from 'lucide-react';
import type { Battle1v1Verdict, MatchReplay, MatchSummary } from '../core/index.js';
import {
  fetchMatchList,
  fetchMatchReplay,
  isStaticDemoBuild,
  pollMatchList,
  type MatchListPayload,
  uploadAgentLog,
} from './api/client.js';
import { sfxEngine } from './audio/sfx.js';
import { MatchHistory } from './components/MatchHistory.js';
import { usePwaInstall } from './hooks/usePwaInstall.js';
import {
  loadCustomTitles,
  loadFavorites,
  migrateLocalMatchPrefs,
  saveCustomTitle,
  toggleFavoriteId,
} from './utils/userPrefs.js';

import { loadSettings, saveSettings, type AppSettings } from './utils/settings.js';
import { matchesPrivacyMode } from './utils/displayHelpers.js';
import { collectLiveAlerts } from './utils/liveAlerts.js';

const Battle1v1SelectorModal = lazy(() =>
  import('./components/Battle1v1SelectorModal.js').then((module) => ({ default: module.Battle1v1SelectorModal })),
);
const Battle1v1View = lazy(() =>
  import('./components/Battle1v1View.js').then((module) => ({ default: module.Battle1v1View })),
);
const CareerStatsView = lazy(() =>
  import('./components/CareerStatsView.js').then((module) => ({ default: module.CareerStatsView })),
);
const LogFoldersModal = lazy(() =>
  import('./components/LogFoldersModal.js').then((module) => ({ default: module.LogFoldersModal })),
);
const ReplayPlayer = lazy(() =>
  import('./components/ReplayPlayer.js').then((module) => ({ default: module.ReplayPlayer })),
);
const ShareCardModal = lazy(() =>
  import('./components/ShareCardModal.js').then((module) => ({ default: module.ShareCardModal })),
);
const SettingsPanel = lazy(() =>
  import('./components/SettingsPanel.js').then((module) => ({ default: module.SettingsPanel })),
);

const NO_CUSTOM_TITLES: Record<string, string> = {};
const EMPTY_MATCHES: MatchSummary[] = [];
const LIVE_POLL_MS = 2_000;

type HomeTab = 'matches' | 'career';

type ShareCardTarget =
  | { mode: 'solo'; match: MatchSummary | MatchReplay; customTitle?: string }
  | { mode: '1v1'; verdict: Battle1v1Verdict };

export function App() {
  // Privacy Shield (Streamer Mode) MUST be ON by default every time the app opens
  const [streamerMode, setStreamerMode] = useState<boolean>(true);
  const [mode, setMode] = useState<'local' | 'demo'>('demo');
  const [serverAvailable, setServerAvailable] = useState<boolean>(() => !isStaticDemoBuild());
  const [matchList, setMatchList] = useState<{ matches: MatchSummary[]; streamer: boolean }>();
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [homeTab, setHomeTab] = useState<HomeTab>('matches');
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [activeReplay, setActiveReplay] = useState<MatchReplay | null>(null);
  const [battlePair, setBattlePair] = useState<{ p1Id: string; p2Id: string } | null>(null);
  const [battleReplays, setBattleReplays] = useState<{
    p1: MatchReplay;
    p2: MatchReplay;
  } | null>(null);
  const [showBattleSelector, setShowBattleSelector] = useState<boolean>(false);
  const [showLogFolders, setShowLogFolders] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState(loadSettings);
  const settingsRef = useRef(settings);
  const [shareCardTarget, setShareCardTarget] = useState<ShareCardTarget | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [customTitles, setCustomTitles] = useState<Record<string, string>>(() =>
    loadCustomTitles(),
  );
  const [favorites, setFavorites] = useState<Set<string>>(() => loadFavorites());

  const quickUploadRef = useRef<HTMLInputElement | null>(null);
  const lastLoadAtRef = useRef<number>(0);
  const pwa = usePwaInstall();
  const streamerRef = useRef(true);
  const listRequest = useRef(0);
  const uploadRequest = useRef(0);
  const listRevision = useRef<{ streamer: boolean; revision?: string } | undefined>(undefined);
  const lastLiveMatches = useRef<MatchSummary[] | undefined>(undefined);
  const matches = matchList?.streamer === streamerMode ? matchList.matches : EMPTY_MATCHES;
  const selectedRevision = matches.find((match) => match.id === selectedMatchId)?.liveRevision;
  const visibleTitles = streamerMode ? NO_CUSTOM_TITLES : customTitles;

  useEffect(() => {
    let disposed = false;
    void migrateLocalMatchPrefs().then((prefs) => {
      if (!disposed && prefs) {
        setCustomTitles(prefs.titles);
        setFavorites(prefs.favorites);
      }
    }).catch(() => {});
    return () => { disposed = true; };
  }, []);

  useEffect(() => {
    sfxEngine.setVolume(settings.sfxVolume);
  }, [settings.sfxVolume]);

  useEffect(() => {
    const enabled = settings.liveSound && serverAvailable && !isStaticDemoBuild();
    sfxEngine.setLiveAlertsEnabled(enabled);
    if (!enabled) return;
    const unlock = () => sfxEngine.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [serverAvailable, settings.liveSound]);

  const updateSettings = useCallback((next: AppSettings) => {
    const saved = saveSettings(next);
    settingsRef.current = saved;
    setSettings(saved);
  }, []);

  const applyMatchList = useCallback((payload: MatchListPayload, streamer: boolean) => {
    if (streamer !== streamerRef.current ||
        payload.matches.some((match) => !matchesPrivacyMode(match, streamer))) return;
    const previousLive = lastLiveMatches.current;
    lastLiveMatches.current = payload.serverAvailable === false ? undefined : payload.matches;
    listRevision.current = { streamer, revision: payload.liveRevision };
    lastLoadAtRef.current = Date.now();
    setMode(payload.mode);
    setServerAvailable(payload.serverAvailable ?? true);
    setMatchList({ matches: payload.matches, streamer });

    const preferences = settingsRef.current;
    if (!previousLive || (!preferences.liveSound && !preferences.liveDesktop)) return;
    const alerts = collectLiveAlerts(previousLive, payload.matches);
    if (preferences.liveSound && alerts.length) sfxEngine.playLiveAlert();
    if (preferences.liveDesktop && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      for (const alert of alerts) {
        try {
          new Notification(alert.title, { body: alert.body, tag: alert.matchId + ':' + alert.kind });
        } catch {
          // Some browsers expose Notification but only support it through a service worker.
        }
      }
    }
  }, []);

  const toggleStreamerMode = () => {
    streamerRef.current = !streamerRef.current;
    uploadRequest.current += 1;
    setStreamerMode(streamerRef.current);
    setLoadingList(true);
    setErrorMessage(null);
    setShareCardTarget(null);
    setShowBattleSelector(false);
    setShowLogFolders(false);
  };

  const handleRenameMatch = useCallback((matchId: string, title: string) => {
    setCustomTitles((prev) => saveCustomTitle(matchId, title, prev));
  }, []);

  const handleToggleFavorite = useCallback((matchId: string) => {
    setFavorites((prev) => toggleFavoriteId(matchId, prev));
  }, []);

  const loadList = useCallback(
    async (streamer: boolean, options?: { silent?: boolean; rescan?: boolean }) => {
      if (streamer !== streamerRef.current) return;
      const request = ++listRequest.current;
      const isCurrent = () => request === listRequest.current && streamer === streamerRef.current;
      if (!options?.silent) setLoadingList(true);
      try {
        const payload = await fetchMatchList(streamer, { rescan: options?.rescan });
        if (!isCurrent()) return;
        applyMatchList(payload, streamer);
      } catch {
        if (isCurrent()) setErrorMessage('Failed to load matches.');
      } finally {
        if (isCurrent()) setLoadingList(false);
      }
    },
    [applyMatchList],
  );

  // Reload match list on mount and whenever Streamer Mode toggles
  useEffect(() => {
    void loadList(streamerMode);
  }, [streamerMode, loadList]);

  useEffect(() => {
    if (isStaticDemoBuild() || !serverAvailable || loadingList) return;
    const controller = new AbortController();
    let timer: number;
    const schedule = () => {
      timer = window.setTimeout(poll, LIVE_POLL_MS);
    };
    const poll = async () => {
      const request = listRequest.current;
      const known = listRevision.current;
      try {
        const payload = await pollMatchList(
          streamerMode,
          known?.streamer === streamerMode ? known.revision : undefined,
          controller.signal,
        );
        if (payload && !controller.signal.aborted &&
            request === listRequest.current && streamerRef.current === streamerMode) {
          applyMatchList(payload, streamerMode);
        }
      } catch {
        // The local connection can be interrupted while the CLI is restarting.
      } finally {
        if (!controller.signal.aborted) schedule();
      }
    };
    schedule();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [applyMatchList, loadingList, serverAvailable, streamerMode]);

  // Quietly refresh local matches when window regains focus (throttled to >= 4s)
  useEffect(() => {
    const onFocus = () => {
      if (isStaticDemoBuild() || serverAvailable || selectedMatchId || battlePair) return;
      if (Date.now() - lastLoadAtRef.current < 4000) return;
      void loadList(streamerMode, { silent: true });
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [streamerMode, loadList, selectedMatchId, battlePair, serverAvailable]);

  // Keep an open replay current as the local log advances.
  useEffect(() => {
    if (!selectedMatchId) {
      setActiveReplay(null);
      return;
    }
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && streamerRef.current === streamerMode;
    void (async () => {
      try {
        const replay = await fetchMatchReplay(selectedMatchId, streamerMode, controller.signal);
        if (current() && matchesPrivacyMode(replay, streamerMode)) {
          setActiveReplay((previous) => previous?.id === replay.id &&
            previous.liveRevision === replay.liveRevision && previous.sanitized === replay.sanitized
            ? previous : replay);
          setErrorMessage(null);
        }
      } catch (err) {
        if (current()) {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to load replay');
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [selectedMatchId, selectedRevision, streamerMode]);

  // Reload BOTH 1v1 battle replays whenever battlePair OR Streamer Mode toggles
  useEffect(() => {
    if (!battlePair) {
      setBattleReplays(null);
      return;
    }
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && streamerRef.current === streamerMode;
    void (async () => {
      try {
        const [p1, p2] = await Promise.all([
          fetchMatchReplay(battlePair.p1Id, streamerMode, controller.signal),
          fetchMatchReplay(battlePair.p2Id, streamerMode, controller.signal),
        ]);
        if (current() && matchesPrivacyMode(p1, streamerMode) && matchesPrivacyMode(p2, streamerMode)) {
          setBattleReplays({ p1, p2 });
          setErrorMessage(null);
        }
      } catch (err) {
        if (current()) {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to load 1v1 battle');
          setBattlePair(null);
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [battlePair, streamerMode]);

  const handleUploadFile = useCallback(
    async (file: File) => {
      const request = ++uploadRequest.current;
      if (file.size > 25 * 1024 * 1024) throw new Error('Uploaded logs must be 25 MB or smaller.');
      const text = await file.text();
      if (request !== uploadRequest.current) return;
      if (!text.trim()) {
        throw new Error('Selected log file is empty.');
      }
      const streamer = streamerRef.current;
      const replay = await uploadAgentLog(text, file.name, streamer);
      await loadList(streamerRef.current);
      if (request !== uploadRequest.current || !matchesPrivacyMode(replay, streamerRef.current)) return;
      setBattlePair(null);
      setActiveReplay(replay);
      setSelectedMatchId(replay.id);
      setErrorMessage(null);
    },
    [loadList],
  );

  const handleStartBattle = useCallback((p1Id: string, p2Id: string) => {
    setShowBattleSelector(false);
    setSelectedMatchId(null);
    setBattlePair({ p1Id, p2Id });
  }, []);

  const handleSelectMatchFromList = useCallback((id: string) => {
    setBattlePair(null);
    setSelectedMatchId(id);
  }, []);

  const canDisplay = (replay: MatchReplay) => matchesPrivacyMode(replay, streamerMode);
  const isPlayerOpen = Boolean(activeReplay && selectedMatchId === activeReplay.id && canDisplay(activeReplay));
  const isBattleOpen = Boolean(battlePair && battleReplays &&
    battlePair.p1Id === battleReplays.p1.id && battlePair.p2Id === battleReplays.p2.id &&
    canDisplay(battleReplays.p1) && canDisplay(battleReplays.p2));
  const isLockedViewport = isPlayerOpen || isBattleOpen;

  return (
    <div
      className={
        isLockedViewport
          ? 'flex h-screen h-dvh max-h-dvh flex-col overflow-hidden bg-[#0B0E14] text-[#F8FAFC]'
          : 'flex min-h-screen flex-col bg-[#0B0E14] text-[#F8FAFC]'
      }
    >
      {/* Persistent Top Broadcast Bar */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-[#222B3C] bg-[#121722]/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          {/* Left: Brand Wordmark + Home Navigation Tabs (MATCHES / CAREER) */}
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => {
                setSelectedMatchId(null);
                setBattlePair(null);
                setHomeTab('matches');
              }}
              className="flex items-center gap-2.5 text-left"
            >
              <div className="chamfer-sm flex h-8 w-8 items-center justify-center border border-[#00F0FF] bg-[#00F0FF]/15 text-[#00F0FF]">
                <Radio className="h-4 w-4" />
              </div>
              <div>
                <div className="font-display flex items-center gap-2 text-lg leading-none font-bold tracking-widest text-[#F8FAFC] uppercase">
                  CLUTCHCAST
                  <span className="border border-[#222B3C] bg-[#0B0E14] px-1.5 py-0.5 text-[10px] text-[#00F0FF]">
                    v1.1.0
                  </span>
                </div>
                <div className="font-mono-tech text-[10px] tracking-wider text-[#8B9BB4] uppercase">
                  AI Coding Esports Replays
                </div>
              </div>
            </button>

            {!isLockedViewport && (
              <nav aria-label="Main views" className="flex items-center border border-[#222B3C] bg-[#0B0E14]">
                <button
                  type="button"
                  onClick={() => setHomeTab('matches')}
                  className={`font-display px-3 py-1.5 text-xs font-bold tracking-wider uppercase transition-colors ${
                    homeTab === 'matches'
                      ? 'bg-[#00F0FF] text-[#0B0E14]'
                      : 'text-[#8B9BB4] hover:text-[#F8FAFC]'
                  }`}
                >
                  MATCHES
                </button>
                <button
                  type="button"
                  onClick={() => setHomeTab('career')}
                  className={`font-display inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold tracking-wider uppercase transition-colors ${
                    homeTab === 'career'
                      ? 'bg-[#00F0FF] text-[#0B0E14]'
                      : 'text-[#8B9BB4] hover:text-[#F8FAFC]'
                  }`}
                >
                  <Trophy className="h-3.5 w-3.5" />
                  CAREER
                </button>
              </nav>
            )}
          </div>

          {/* Right Controls: Discrete PRIVATE pill + Install App + Quick Upload + STREAMER MODE */}
          <div className="flex flex-wrap items-center gap-2.5 max-sm:gap-1 max-sm:[&>button]:px-1.5 max-sm:[&>button]:text-[10px]">
            {streamerMode && (
              <span
                title="Private mode active — paths, secrets, and raw code are masked"
                className="hidden items-center gap-1 border border-[#00F0FF]/35 bg-[#00F0FF]/10 px-2 py-1 text-[10px] font-bold tracking-widest text-[#00F0FF] uppercase sm:inline-flex"
              >
                <Lock className="h-3 w-3" />
                PRIVATE
              </span>
            )}

            {pwa.canInstall && !pwa.isInstalled && (
              <button
                type="button"
                onClick={() => void pwa.promptInstall()}
                className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#10B981]/60 bg-[#10B981]/12 px-2.5 py-1.5 text-xs font-bold tracking-wider text-[#10B981] uppercase transition-colors hover:bg-[#10B981] hover:text-[#0B0E14]"
              >
                <Download className="h-3.5 w-3.5" />
                INSTALL APP
              </button>
            )}

            <input
              ref={quickUploadRef}
              type="file"
              accept=".jsonl,.json,application/json,text/plain"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void handleUploadFile(file).catch((err: unknown) => {
                    setErrorMessage(err instanceof Error ? err.message : 'Upload failed');
                  });
                }
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => quickUploadRef.current?.click()}
              className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#222B3C] bg-[#0B0E14] px-3 py-1.5 text-xs font-bold tracking-wider text-[#8B9BB4] uppercase transition-colors hover:border-[#00F0FF]/60 hover:text-[#F8FAFC]"
            >
              <Upload className="h-3.5 w-3.5" />
              LOAD LOG
            </button>

            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#222B3C] bg-[#0B0E14] px-3 py-1.5 text-xs font-bold tracking-wider text-[#8B9BB4] uppercase hover:border-[#00F0FF]/60 hover:text-[#F8FAFC]"
            >
              <Settings className="h-3.5 w-3.5" />
              SETTINGS
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={streamerMode}
              onClick={toggleStreamerMode}
              className={`chamfer-btn font-display inline-flex items-center gap-2 border px-3.5 py-1.5 text-xs font-bold tracking-widest uppercase transition-all ${
                streamerMode
                  ? 'border-[#00F0FF] bg-[#00F0FF]/15 text-[#00F0FF] shadow-[0_0_12px_rgba(0,240,255,0.18)]'
                  : 'border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]'
              }`}
            >
              {streamerMode ? (
                <Shield className="h-3.5 w-3.5" />
              ) : (
                <ShieldOff className="h-3.5 w-3.5" />
              )}
              STREAMER MODE: {streamerMode ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
      </header>

      {errorMessage && (
        <div className="mx-auto mt-3 w-full max-w-7xl shrink-0 px-4">
          <div className="flex items-center justify-between gap-3 border border-[#FF3B5C] bg-[#FF3B5C]/15 px-4 py-2 text-xs text-[#FF3B5C]">
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="font-display text-[10px] font-bold tracking-wider uppercase underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <Suspense fallback={<p role="status" className="m-4 text-sm text-[#CBD5E1]">Loading view…</p>}>
      {isBattleOpen && battleReplays ? (
        <Battle1v1View
          p1Replay={battleReplays.p1}
          p2Replay={battleReplays.p2}
          p1Title={visibleTitles[battleReplays.p1.id]}
          p2Title={visibleTitles[battleReplays.p2.id]}
          streamerMode={streamerMode}
          onOpenShareCard={(verdict) => setShareCardTarget({ mode: '1v1', verdict })}
          onBack={() => setBattlePair(null)}
        />
      ) : isPlayerOpen && activeReplay ? (
        <ReplayPlayer
          key={activeReplay.id}
          replay={activeReplay}
          defaultSpeed={settings.defaultSpeed}
          defaultMode={settings.defaultReplayMode}
          streamerMode={streamerMode}
          customTitle={visibleTitles[activeReplay.id]}
          onRenameMatch={(title) => handleRenameMatch(activeReplay.id, title)}
          onShareCard={(replay, customTitle) =>
            setShareCardTarget({ mode: 'solo', match: replay, customTitle })
          }
          onBack={() => setSelectedMatchId(null)}
        />
      ) : homeTab === 'career' ? (
        <CareerStatsView
          matches={matches}
          customTitles={visibleTitles}
          onSelectMatch={handleSelectMatchFromList}
        />
      ) : (
        <MatchHistory
          key={streamerMode ? 'private' : 'raw'}
          matches={matches}
          mode={mode}
          serverAvailable={serverAvailable}
          loading={loadingList}
          streamerMode={streamerMode}
          customTitles={visibleTitles}
          favorites={favorites}
          hideTinyChatsDefault={settings.hideTinyChats}
          minimumTurns={settings.minimumTurns}
          onSelectMatch={handleSelectMatchFromList}
          onRenameMatch={handleRenameMatch}
          onToggleFavorite={handleToggleFavorite}
          onUploadFile={handleUploadFile}
          onOpenBattle1v1={() => setShowBattleSelector(true)}
          onOpenLogFolders={() => setShowLogFolders(true)}
          onShareCard={(match) =>
            setShareCardTarget({
              mode: 'solo',
              match,
              customTitle: visibleTitles[match.id],
            })
          }
        />
      )}
      </Suspense>

      {/* Loading a dialog must not hide the player and restart its layout effects. */}
      <Suspense fallback={null}>
      {showBattleSelector && (
        <Battle1v1SelectorModal
          matches={matches}
          customTitles={visibleTitles}
          streamerMode={streamerMode}
          onStartBattle={handleStartBattle}
          onClose={() => setShowBattleSelector(false)}
        />
      )}

      {showLogFolders && (
        <LogFoldersModal
          mode={mode}
          streamerMode={streamerMode}
          onFoldersChanged={() => loadList(streamerMode, { rescan: true })}
          onClose={() => setShowLogFolders(false)}
        />
      )}

      {shareCardTarget &&
        (shareCardTarget.mode === 'solo' ? (
          <ShareCardModal
            mode="solo"
            match={shareCardTarget.match}
            customTitle={shareCardTarget.customTitle}
            streamerMode={streamerMode}
            onClose={() => setShareCardTarget(null)}
          />
        ) : (
          <ShareCardModal
            mode="1v1"
            verdict={shareCardTarget.verdict}
            streamerMode={streamerMode}
            onClose={() => setShareCardTarget(null)}
          />
        ))}
      {showSettings && (
        <SettingsPanel settings={settings} liveAvailable={serverAvailable} onChange={updateSettings} onClose={() => setShowSettings(false)} />
      )}
      </Suspense>
    </div>
  );
}
