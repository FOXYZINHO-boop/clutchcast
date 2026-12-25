import { exportMatchSlug } from '../export/matchSlug.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Lock, Share2, ShieldAlert, X } from 'lucide-react';
import type { MatchReplay, MatchSummary } from '../../core/index.js';
import type { Battle1v1Verdict } from '../../core/battle1v1.js';
import {
  copyPngBlobToClipboard,
  downloadPngBlob,
  generateBattle1v1ShareCardBlob,
  generateSoloShareCardBlob,
  isClipboardImageSupported,
  renderBattle1v1ShareCard,
  renderSoloShareCard,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
} from '../export/shareCard.js';

export type ShareCardModalProps =
  | {
      mode: 'solo';
      match: MatchSummary | MatchReplay;
      customTitle?: string;
      streamerMode: boolean;
      onClose: () => void;
    }
  | {
      mode: '1v1';
      verdict: Battle1v1Verdict;
      streamerMode: boolean;
      onClose: () => void;
    };

export function ShareCardModal(props: ShareCardModalProps) {
  const { streamerMode, onClose } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canCopy = useMemo(() => isClipboardImageSupported(), []);

  const copiedTimer = useRef<number | undefined>(undefined);
  const exportRef = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => {
    exportRef.current?.abort();
    window.clearTimeout(copiedTimer.current);
  }, [streamerMode]);

  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Close on Esc key
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  // Render crisp 1200x675 preview canvas (and re-render once web fonts settle)
  useLayoutEffect(() => {
    let cancelled = false;
    const draw = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (props.mode === 'solo') {
        renderSoloShareCard(ctx, {
          match: props.match,
          customTitle: props.customTitle,
          streamerMode,
        });
      } else {
        renderBattle1v1ShareCard(ctx, {
          verdict: props.verdict,
          streamerMode,
        });
      }
    };

    draw();

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(draw);
    }

    return () => {
      cancelled = true;
    };
  }, [props, streamerMode]);

  const buildBlob = (signal: AbortSignal): Promise<Blob> => {
    if (props.mode === 'solo') {
      return generateSoloShareCardBlob({
        match: props.match,
        customTitle: props.customTitle,
        streamerMode,
      }, signal);
    }
    return generateBattle1v1ShareCardBlob({
      verdict: props.verdict,
      streamerMode,
    }, signal);
  };

  const resolveFileName = (): string => {
    if (props.mode === 'solo') {
      const slug = exportMatchSlug(props.match.id, streamerMode);
      return `clutchcast-card-${slug}.png`;
    }
    const p1Slug = props.verdict.p1.agent.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'p1';
    const p2Slug = props.verdict.p2.agent.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'p2';
    return `clutchcast-1v1-${p1Slug}-vs-${p2Slug}.png`;
  };

  const handleDownload = async () => {
    const controller = new AbortController();
    exportRef.current = controller;
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const blob = await buildBlob(controller.signal);
      if (controller.signal.aborted) return;
      const fileName = resolveFileName();
      downloadPngBlob(blob, fileName);
      setStatusMessage(`Saved ${fileName} (1200×675 PNG).`);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Could not download share card.');
      }
    } finally {
      if (exportRef.current === controller) {
        exportRef.current = null;
        setBusy(false);
      }
    }
  };

  const handleCopy = async () => {
    if (!canCopy) return;
    const controller = new AbortController();
    exportRef.current = controller;
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const blob = await buildBlob(controller.signal);
      if (controller.signal.aborted) return;
      const ok = await copyPngBlobToClipboard(blob);
      if (controller.signal.aborted) return;
      if (ok) {
        setCopied(true);
        setStatusMessage('Copied 1200×675 PNG image to clipboard.');
        window.clearTimeout(copiedTimer.current);
        copiedTimer.current = window.setTimeout(() => setCopied(false), 2_000);
      } else {
        setError('Clipboard copy was blocked by the browser. Use Download PNG instead.');
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Could not copy image.');
      }
    } finally {
      if (exportRef.current === controller) {
        exportRef.current = null;
        setBusy(false);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={props.mode === 'solo' ? 'Share Match Card' : 'Share 1v1 Battle Card'}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
    >
      {/* Dedicated outer wrapper so unlayered .chamfer-panel { position: relative } never overrides fixed positioning */}
      <div className="w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
        <div className="chamfer-panel max-h-[92vh] overflow-y-auto border-[#00F0FF]/40 p-5 shadow-2xl">
          <header className="flex items-center justify-between border-b border-[#222B3C] pb-3">
            <div className="flex items-center gap-2">
              <Share2 className="h-4 w-4 text-[#00F0FF]" />
              <h2 className="font-display text-base font-bold tracking-widest text-[#F8FAFC] uppercase">
                {props.mode === 'solo' ? 'Share Match Card' : 'Share 1v1 Battle Card'}
              </h2>
              <span className="font-mono-tech border border-[#222B3C] bg-[#0B0E14] px-2 py-0.5 text-[10px] text-[#8B9BB4]">
                1200×675 PNG
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close share card modal"
              className="text-[#8B9BB4] hover:text-[#F8FAFC]"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          <div className="mt-4 space-y-4">
            {/* Crisp live 1200x675 Canvas preview */}
            <div className="overflow-hidden border border-[#26354E] bg-[#080B12] p-2">
              <canvas
                ref={canvasRef}
                width={SHARE_CARD_WIDTH}
                height={SHARE_CARD_HEIGHT}
                className="block aspect-video w-full"
              />
            </div>

            {statusMessage && (
              <div className="border border-[#10B981]/50 bg-[#10B981]/10 px-3 py-2 text-xs text-[#10B981]">
                {statusMessage}
              </div>
            )}
            {error && (
              <div className="border border-[#FF3B5C]/50 bg-[#FF3B5C]/10 px-3 py-2 text-xs text-[#FF3B5C]">
                {error}
              </div>
            )}

            {/* Footer bar: Privacy indicator + Copy + Download */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#222B3C] pt-3">
              <div
                className={`flex items-center gap-1.5 text-xs ${
                  streamerMode ? 'text-[#00F0FF]' : 'text-[#F59E0B]'
                }`}
              >
                {streamerMode ? (
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {streamerMode
                    ? 'Private Mode ON — paths, URLs, and secrets stay hidden.'
                    : 'Private Mode OFF — full match title shown on card.'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {canCopy && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCopy()}
                    className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#00F0FF]/50 bg-[#0B0E14] px-3.5 py-2 text-xs font-bold tracking-wider text-[#00F0FF] uppercase transition-colors hover:bg-[#00F0FF]/10 disabled:opacity-40"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#10B981]" />
                        <span className="text-[#10B981]">COPIED!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        COPY IMAGE
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDownload()}
                  className="chamfer-btn font-display inline-flex items-center gap-2 border border-[#10B981] bg-[#10B981] px-4 py-2 text-xs font-bold tracking-widest text-[#0B0E14] uppercase transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  DOWNLOAD PNG
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
