import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Film,
  Image as ImageIcon,
  Lock,
  ShieldAlert,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  buildPlaybackTimeline,
  formatCompactDuration,
  formatHighlightLabel,
  type MatchReplay,
  type TimelineMode,
} from '../../core/index.js';
import {
  detectExportCodecSupport,
  exportReplayClip,
  exportSnapshotPng,
  triggerBlobDownload,
  type ExportAspect,
  type ExportResolution,
} from '../export/clipExporter.js';
import { exportMatchSlug } from '../export/matchSlug.js';
import type { ClipTrimRange } from '../utils/clipTrim.js';

interface ExportClipModalProps {
  replay: MatchReplay;
  currentTimeMs: number;
  streamerMode: boolean;
  timelineMode?: TimelineMode;
  realDurationMs?: number;
  customTitle?: string;
  trimRange?: ClipTrimRange;
  onClose: () => void;
}

type ClipMode = 'highlight' | 'custom';

const MAX_UNPACED_MODAL_MS = 180_000;

export function ExportClipModal({
  replay,
  currentTimeMs,
  streamerMode,
  timelineMode = 'full',
  realDurationMs,
  customTitle,
  trimRange,
  onClose,
}: ExportClipModalProps) {
  const codec = useMemo(() => detectExportCodecSupport(), []);

  // Defensive safeguard: if an unpaced multi-hour replay is passed directly, apply Smart Pacing
  const defensivePaced = useMemo(() => {
    if (!trimRange && replay.durationMs > MAX_UNPACED_MODAL_MS) {
      return buildPlaybackTimeline(replay, { smartPacing: true, mode: timelineMode });
    }
    return null;
  }, [replay, timelineMode, trimRange]);

  const activeReplay = defensivePaced ? defensivePaced.replay : replay;
  const originalDurationMs =
    realDurationMs ?? defensivePaced?.realDurationMs ?? activeReplay.durationMs;
  const isCompressed = activeReplay.durationMs < originalDurationMs - 500;
  const isHighlightsMode = timelineMode === 'highlights';

  const hasHighlights = activeReplay.highlights.length > 0;
  const totalDurationSec = Math.max(1, Math.ceil(activeReplay.durationMs / 1000));

  const [clipMode, setClipMode] = useState<ClipMode>(
    !isHighlightsMode && hasHighlights ? 'highlight' : 'custom',
  );
  const [selectedHighlightId, setSelectedHighlightId] = useState<string>(
    activeReplay.highlights[0]?.id ?? '',
  );
  const [startSec, setStartSec] = useState<number>(0);
  const [endSec, setEndSec] = useState<number>(totalDurationSec);
  const [aspect, setAspect] = useState<ExportAspect>('9:16');
  const [resolution, setResolution] = useState<ExportResolution>('720p');
  const [speed, setSpeed] = useState<number>(2);
  const [includeAudio, setIncludeAudio] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => abortRef.current?.abort(), [streamerMode]);

  // Reset range & selected highlight whenever replay, paced duration, or timelineMode changes
  useEffect(() => {
    const nextTotalSec = Math.max(1, Math.ceil(activeReplay.durationMs / 1000));
    setStartSec(0);
    setEndSec(nextTotalSec);
    setSelectedHighlightId(activeReplay.highlights[0]?.id ?? '');
    setClipMode(
      timelineMode !== 'highlights' && activeReplay.highlights.length > 0 ? 'highlight' : 'custom',
    );
    setStatusMessage(null);
    setError(null);
  }, [activeReplay.id, activeReplay.durationMs, activeReplay.highlights, timelineMode]);

  const resolvedRange = useMemo(() => {
    if (trimRange) return trimRange;
    if (clipMode === 'highlight' && hasHighlights) {
      const hl =
        activeReplay.highlights.find((h) => h.id === selectedHighlightId) ??
        activeReplay.highlights[0];
      if (hl) {
        return { startMs: hl.clipStartMs, endMs: hl.clipEndMs };
      }
    }
    const maxStart = Math.max(0, activeReplay.durationMs - 500);
    const s = Math.max(0, Math.min(startSec * 1000, maxStart));
    const e = Math.max(
      Math.min(activeReplay.durationMs, s + 1000),
      Math.min(endSec * 1000, activeReplay.durationMs),
    );
    return { startMs: s, endMs: e };
  }, [
    trimRange,
    clipMode,
    hasHighlights,
    activeReplay.highlights,
    selectedHighlightId,
    startSec,
    endSec,
    activeReplay.durationMs,
  ]);

  const previewOffsetMs = useMemo(() => {
    if (trimRange) return Math.min(trimRange.endMs, Math.max(trimRange.startMs, currentTimeMs));
    if (clipMode === 'highlight' && hasHighlights) {
      const hl =
        activeReplay.highlights.find((h) => h.id === selectedHighlightId) ??
        activeReplay.highlights[0];
      if (hl) return hl.offsetMs;
    }
    const clampedCurrent = Math.max(0, Math.min(currentTimeMs, activeReplay.durationMs));
    return clampedCurrent > 0
      ? clampedCurrent
      : Math.round((resolvedRange.startMs + resolvedRange.endMs) / 2);
  }, [
    trimRange,
    clipMode,
    hasHighlights,
    activeReplay.highlights,
    activeReplay.durationMs,
    selectedHighlightId,
    currentTimeMs,
    resolvedRange,
  ]);

  const previewDataUrl = useMemo(() => {
    try {
      return exportSnapshotPng({
        replay: activeReplay,
        streamerMode,
        offsetMs: previewOffsetMs,
        aspect,
        resolution: '720p',
        customTitle,
      });
    } catch {
      return null;
    }
  }, [activeReplay, streamerMode, previewOffsetMs, aspect, customTitle]);

  const handleExportVideo = async () => {
    setError(null);
    setStatusMessage(null);
    setExporting(true);
    setProgress(0);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await exportReplayClip({
        replay: activeReplay,
        streamerMode,
        startMs: resolvedRange.startMs,
        endMs: resolvedRange.endMs,
        trimRange,
        aspect,
        resolution,
        playbackSpeed: speed,
        includeAudio,
        timelineMode,
        customTitle,
        onProgress: setProgress,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      triggerBlobDownload(result.blob, result.fileName);
      const audioNote = result.hasAudio ? 'with SFX audio' : 'video only';
      setStatusMessage(
        `Saved ${result.fileName} (${result.width}×${result.height}, ${(result.blob.size / 1024).toFixed(0)} KB, ${audioNote}).`,
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Export failed.');
      }
    } finally {
      if (abortRef.current === controller) {
        setExporting(false);
        abortRef.current = null;
      }
    }
  };

  const handleExportPng = () => {
    setError(null);
    try {
      const dataUrl = exportSnapshotPng({
        replay: activeReplay,
        streamerMode,
        offsetMs: previewOffsetMs,
        aspect,
        resolution,
        customTitle,
      });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `clutchcast-${exportMatchSlug(activeReplay.id, streamerMode)}-${aspect === '16:9' ? '16x9' : '9x16'}.png`;
      a.click();
      setStatusMessage(`Saved ${aspect} PNG snapshot.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Snapshot export failed.');
    }
  };

  const handleCancelOrClose = () => {
    if (exporting && abortRef.current) {
      abortRef.current.abort();
    }
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Video Clip"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="chamfer-panel max-h-[92vh] w-full max-w-3xl overflow-y-auto border-[#00F0FF]/40 p-5 shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#222B3C] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Film className="h-4 w-4 text-[#10B981]" />
            <h2 className="font-display text-base font-bold tracking-widest text-[#F8FAFC] uppercase">
              Export Video Clip
            </h2>
            {isHighlightsMode && (
              <span className="font-display inline-flex items-center gap-1 border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#F59E0B] uppercase">
                <Sparkles className="h-3 w-3" />
                HIGHLIGHTS MODE
              </span>
            )}
            {isCompressed && (
              <span
                title={`Original session span: ${formatCompactDuration(originalDurationMs)}`}
                className="font-display border border-[#00F0FF]/40 bg-[#00F0FF]/10 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#00F0FF] uppercase"
              >
                SMART PACED • REAL {formatCompactDuration(originalDurationMs)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleCancelOrClose}
            aria-label="Close export modal"
            className="text-[#8B9BB4] hover:text-[#F8FAFC]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="mt-4 grid grid-cols-1 gap-5 text-xs md:grid-cols-[1fr_240px]">
          {/* Left column: Export controls */}
          <div className="space-y-4">
            {/* Privacy indicator */}
            <div
              className={`flex items-center gap-2 border px-3 py-2 ${
                streamerMode
                  ? 'border-[#00F0FF]/40 bg-[#00F0FF]/10 text-[#00F0FF]'
                  : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]'
              }`}
            >
              {streamerMode ? (
                <Lock className="h-4 w-4 shrink-0" />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0" />
              )}
              <span>
                {streamerMode
                  ? 'Private Mode ON — local paths, secrets, and raw code stay hidden.'
                  : 'Private Mode OFF — file paths and code details may appear in this clip.'}
              </span>
            </div>

            {/* Clip range controls */}
            {trimRange ? (
              <div className="border border-[#00F0FF]/40 bg-[#00F0FF]/10 px-3 py-2">
                <p className="font-display font-bold tracking-wider uppercase text-[#00F0FF]">Timeline Trim</p>
                <p className="font-mono-tech mt-1 text-[#F8FAFC]">
                  In {(trimRange.startMs / 1000).toFixed(2)}s · Out {(trimRange.endMs / 1000).toFixed(2)}s
                </p>
              </div>
            ) : (
              <>
                <div>
                  <div className="font-display mb-1.5 text-[11px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                    Clip Range
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!hasHighlights}
                      onClick={() => setClipMode('highlight')}
                      className={`chamfer-sm font-display border py-2 text-xs font-bold uppercase ${
                        clipMode === 'highlight'
                          ? 'border-[#00F0FF] bg-[#00F0FF]/15 text-[#00F0FF]'
                          : 'border-[#222B3C] bg-[#0B0E14] text-[#8B9BB4] disabled:opacity-40'
                      }`}
                    >
                      Auto Highlight
                    </button>
                    <button
                      type="button"
                      onClick={() => setClipMode('custom')}
                      className={`chamfer-sm font-display border py-2 text-xs font-bold uppercase ${
                        clipMode === 'custom'
                          ? 'border-[#00F0FF] bg-[#00F0FF]/15 text-[#00F0FF]'
                          : 'border-[#222B3C] bg-[#0B0E14] text-[#8B9BB4]'
                      }`}
                    >
                      Custom Time
                    </button>
                  </div>
                </div>

                {clipMode === 'highlight' && hasHighlights ? (
                  <div>
                    <label
                      htmlFor="cc-highlight-select"
                      className="font-display mb-1 block text-[11px] font-bold tracking-wider text-[#8B9BB4] uppercase"
                    >
                      Highlight Moment
                    </label>
                    <select
                      id="cc-highlight-select"
                      value={selectedHighlightId}
                      onChange={(e) => setSelectedHighlightId(e.target.value)}
                      className="w-full border border-[#222B3C] bg-[#0B0E14] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#00F0FF] focus:outline-none"
                    >
                      {activeReplay.highlights.map((hl) => (
                        <option key={hl.id} value={hl.id}>
                          {formatHighlightLabel(hl.badge)} — {hl.description} (
                          {(hl.clipStartMs / 1000).toFixed(1)}s → {(hl.clipEndMs / 1000).toFixed(1)}s)
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="cc-start-sec"
                        className="font-display mb-1 block text-[11px] font-bold tracking-wider text-[#8B9BB4] uppercase"
                      >
                        Start (sec)
                      </label>
                      <input
                        id="cc-start-sec"
                        type="number"
                        min={0}
                        max={Math.max(0, totalDurationSec - 1)}
                        value={startSec}
                        onChange={(e) => setStartSec(Number(e.target.value))}
                        className="font-mono-tech w-full border border-[#222B3C] bg-[#0B0E14] px-3 py-1.5 text-xs text-[#F8FAFC]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="cc-end-sec"
                        className="font-display mb-1 block text-[11px] font-bold tracking-wider text-[#8B9BB4] uppercase"
                      >
                        End (sec) — max {totalDurationSec}s
                      </label>
                      <input
                        id="cc-end-sec"
                        type="number"
                        min={1}
                        max={totalDurationSec}
                        value={endSec}
                        onChange={(e) => setEndSec(Number(e.target.value))}
                        className="font-mono-tech w-full border border-[#222B3C] bg-[#0B0E14] px-3 py-1.5 text-xs text-[#F8FAFC]"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Aspect Ratio + Resolution + Speed */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <div className="font-display mb-1 text-[11px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                  Format
                </div>
                <div className="flex border border-[#222B3C] bg-[#0B0E14]">
                  {(['16:9', '9:16'] as const).map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setAspect(ratio)}
                      className={`font-display flex-1 py-1.5 text-xs font-bold ${
                        aspect === ratio ? 'bg-[#00F0FF] text-[#0B0E14]' : 'text-[#8B9BB4]'
                      }`}
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
                <div className="mt-1 text-[10px] text-[#8B9BB4]">
                  {aspect === '16:9' ? 'X / YouTube' : 'TikTok / Reels'}
                </div>
              </div>

              <div>
                <div className="font-display mb-1 text-[11px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                  Quality
                </div>
                <div className="flex border border-[#222B3C] bg-[#0B0E14]">
                  {(['720p', '1080p'] as const).map((res) => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setResolution(res)}
                      className={`font-display flex-1 py-1.5 text-xs font-bold ${
                        resolution === res ? 'bg-[#00F0FF] text-[#0B0E14]' : 'text-[#8B9BB4]'
                      }`}
                    >
                      {res}
                    </button>
                  ))}
                </div>
                <div className="mt-1 text-[10px] text-[#8B9BB4]">
                  {aspect === '16:9'
                    ? resolution === '1080p'
                      ? '1920×1080'
                      : '1280×720'
                    : resolution === '1080p'
                      ? '1080×1920'
                      : '720×1280'}
                </div>
              </div>

              <div>
                <div className="font-display mb-1 text-[11px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                  Speed
                </div>
                <div className="flex border border-[#222B3C] bg-[#0B0E14]">
                  {[1, 2, 4].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSpeed(s)}
                      className={`font-display flex-1 py-1.5 text-xs font-bold ${
                        speed === s ? 'bg-[#00F0FF] text-[#0B0E14]' : 'text-[#8B9BB4]'
                      }`}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
                <div className="mt-1 text-[10px] text-[#8B9BB4]">
                  ~{trimRange
                    ? ((resolvedRange.endMs - resolvedRange.startMs) / 1000 / speed).toFixed(1)
                    : Math.max(1, Math.round((resolvedRange.endMs - resolvedRange.startMs) / 1000 / speed))}s clip
                </div>
              </div>
            </div>

            {/* Synced Sound Effects toggle */}
            <div className="flex items-center justify-between border border-[#222B3C] bg-[#0B0E14] px-3 py-2">
              <div className="flex items-center gap-2 text-[#CBD5E1]">
                {includeAudio ? (
                  <Volume2 className="h-4 w-4 text-[#10B981]" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[#8B9BB4]" />
                )}
                <span>Include synced arcade sound effects</span>
              </div>
              <button
                type="button"
                onClick={() => setIncludeAudio((prev) => !prev)}
                className={`font-display border px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                  includeAudio
                    ? 'border-[#10B981]/60 bg-[#10B981]/15 text-[#10B981]'
                    : 'border-[#222B3C] bg-[#121722] text-[#8B9BB4]'
                }`}
              >
                {includeAudio ? 'ON' : 'OFF'}
              </button>
            </div>

            {!codec.supported && (
              <div className="flex items-start gap-2 border border-[#F59E0B]/50 bg-[#F59E0B]/10 p-3 text-[#F59E0B]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>{codec.reason}</div>
              </div>
            )}

            {exporting && (
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-[#00F0FF]">
                  <span className="font-display font-bold uppercase">Rendering Video Clip…</span>
                  <span className="font-mono-tech">{progress}%</span>
                </div>
                <div className="h-2 w-full bg-[#222B3C]">
                  <div className="h-full bg-[#10B981] transition-all" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            {statusMessage && (
              <div className="border border-[#10B981]/50 bg-[#10B981]/10 px-3 py-2 text-[#10B981]">
                {statusMessage}
              </div>
            )}
            {error && (
              <div className="border border-[#FF3B5C]/50 bg-[#FF3B5C]/10 px-3 py-2 text-[#FF3B5C]">
                {error}
              </div>
            )}
          </div>

          {/* Right column: Live rendered frame preview */}
          <div className="flex flex-col items-center justify-between border border-[#222B3C] bg-[#080B12] p-3">
            <div className="font-display mb-2 flex w-full items-center justify-between text-[10px] font-bold tracking-wider text-[#8B9BB4] uppercase">
              <span>Live Preview</span>
              <span className="text-[#00F0FF]">{aspect}</span>
            </div>
            <div className="flex flex-1 items-center justify-center">
              {previewDataUrl ? (
                <img
                  src={previewDataUrl}
                  alt={`${aspect} clip frame preview`}
                  className="max-h-[340px] w-auto border border-[#26354E] object-contain shadow-lg"
                />
              ) : (
                <div className="py-12 text-center text-[11px] text-[#8B9BB4]">
                  Preview unavailable
                </div>
              )}
            </div>
            <div className="mt-2 text-center text-[10px] text-[#8B9BB4]">
              {aspect === '9:16'
                ? 'Fighter Card + Full Pixel Arena + 3 Latest Actions'
                : 'Fighter Card + Map + Pixel Arena + Action Log'}
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#222B3C] pt-3">
          <button
            type="button"
            onClick={handleExportPng}
            disabled={exporting}
            className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#222B3C] bg-[#0B0E14] px-3 py-2 text-xs font-bold tracking-wider text-[#8B9BB4] uppercase hover:border-[#00F0FF]/50 hover:text-[#F8FAFC] disabled:opacity-40"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            PNG SNAPSHOT
          </button>

          <button
            type="button"
            onClick={() => void handleExportVideo()}
            disabled={exporting || !codec.supported}
            className="chamfer-btn font-display inline-flex items-center gap-2 border border-[#10B981] bg-[#10B981] px-4 py-2 text-xs font-bold tracking-widest text-[#0B0E14] uppercase transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? `EXPORTING ${progress}%` : `EXPORT ${aspect} VIDEO`}
          </button>
        </div>
      </div>
    </div>
  );
}
