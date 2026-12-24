import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, FolderPlus, Lock, RefreshCw, Terminal, Trash2, X } from 'lucide-react';
import {
  addLogFolder,
  fetchFolders,
  isLocalServerAvailable,
  removeLogFolder,
  rescanLogFolders,
  type FoldersPayload,
} from '../api/client.js';
import { getMascotPalette } from '../sprites/index.js';

export interface LogFoldersModalProps {
  mode: 'local' | 'demo';
  streamerMode: boolean;
  onFoldersChanged: () => Promise<void> | void;
  onClose: () => void;
}

export function LogFoldersModal({
  mode: _mode,
  streamerMode,
  onFoldersChanged,
  onClose,
}: LogFoldersModalProps) {
  const [serverConnected, setServerConnected] = useState<boolean | null>(null);
  const [payload, setPayload] = useState<FoldersPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [folderInput, setFolderInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [rescanning, setRescanning] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadFolders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const hasServer = await isLocalServerAvailable(true);
      setServerConnected(hasServer);
      if (!hasServer) {
        setPayload(null);
        return;
      }
      const data = await fetchFolders(streamerMode);
      setPayload(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load log folders.');
    } finally {
      setLoading(false);
    }
  }, [streamerMode]);

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = folderInput.trim();
    if (!trimmed) return;

    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await addLogFolder(trimmed, streamerMode);
      setPayload(updated);
      setFolderInput('');
      setStatusMessage('Folder added and matches rescanned.');
      await onFoldersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add folder.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (folderPath: string) => {
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await removeLogFolder(folderPath, streamerMode);
      setPayload(updated);
      setStatusMessage('Custom folder removed and matches updated.');
      await onFoldersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove folder.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRescanNow = async () => {
    setRescanning(true);
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await rescanLogFolders(streamerMode);
      setPayload(updated);
      const countText =
        typeof updated.localCount === 'number'
          ? `Rescan complete — ${updated.localCount} local match${updated.localCount === 1 ? '' : 'es'} loaded.`
          : 'Rescan complete — match list refreshed.';
      setStatusMessage(countText);
      await onFoldersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rescan folders.');
    } finally {
      setRescanning(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Log Folders"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl">
        <div className="chamfer-panel flex max-h-[88dvh] flex-col overflow-hidden border-[#00F0FF]/45 bg-[#0D121D] shadow-2xl">
          {/* Header */}
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[#222B3C] bg-[#121722] px-5 py-3">
            <div className="flex items-center gap-2.5">
              <FolderOpen className="h-4 w-4 text-[#00F0FF]" />
              <h2 className="font-display text-base font-bold tracking-widest text-[#F8FAFC] uppercase">
                LOG FOLDERS
              </h2>
              {streamerMode && (
                <span className="inline-flex items-center gap-1 border border-[#00F0FF]/35 bg-[#00F0FF]/10 px-1.5 py-0.5 text-[9px] font-bold tracking-widest text-[#00F0FF] uppercase">
                  <Lock className="h-2.5 w-2.5" />
                  PRIVATE
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {serverConnected && (
                <button
                  type="button"
                  disabled={rescanning || submitting}
                  onClick={() => void handleRescanNow()}
                  className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#10B981]/60 bg-[#10B981]/12 px-2.5 py-1 text-[11px] font-bold tracking-wider text-[#10B981] uppercase transition-colors hover:bg-[#10B981] hover:text-[#0B0E14] disabled:opacity-40"
                >
                  <RefreshCw className={`h-3 w-3 ${rescanning ? 'animate-spin' : ''}`} />
                  {rescanning ? 'RESCANNING…' : 'RESCAN NOW'}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Log Folders"
                className="border border-[#222B3C] bg-[#0B0E14] p-1.5 text-[#8B9BB4] transition-colors hover:border-[#00F0FF]/60 hover:text-[#F8FAFC]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>

          {/* Body */}
          <div className="action-log-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-xs">
            {serverConnected === false ? (
              <div className="border border-[#00F0FF]/40 bg-[#00F0FF]/10 p-4">
                <div className="font-display flex items-center gap-2 text-sm font-bold tracking-wider text-[#00F0FF] uppercase">
                  <Terminal className="h-4 w-4" />
                  LOCAL CLI REQUIRED FOR CUSTOM FOLDERS
                </div>
                <p className="mt-2 leading-relaxed text-[#CBD5E1]">
                  You are currently viewing static Demo Mode. To auto-scan local folders for Claude
                  Code, Codex CLI, Gemini CLI, Antigravity, and Cursor—or add persistent custom log
                  folders—launch ClutchCast locally:
                </p>
                <div className="font-mono-tech mt-3 border border-[#222B3C] bg-[#0B0E14] px-3 py-2 text-xs text-[#10B981]">
                  npx clutchcast
                </div>
                <p className="mt-2 text-[11px] text-[#8B9BB4]">
                  You can still drag and drop any <code>.jsonl</code> or <code>.json</code> log
                  directly into Match History right now!
                </p>
              </div>
            ) : (
              <>
                {/* Per-Agent Auto-Scan Summary Strip */}
                {payload?.agentSummary && payload.agentSummary.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-display text-[11px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                      AUTO-SCAN SUMMARY
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {payload.agentSummary.map((item) => {
                        const palette = getMascotPalette(item.mascotId);
                        return (
                          <div
                            key={item.agent}
                            className="border border-[#222B3C] bg-[#0B0E14] px-3 py-2"
                            style={{ borderLeftColor: palette.glow, borderLeftWidth: '3px' }}
                          >
                            <div className="font-display text-[11px] font-bold tracking-wider text-[#F8FAFC] uppercase">
                              {item.agent}
                            </div>
                            <div className="font-mono-tech mt-0.5 flex items-center justify-between text-[10px] text-[#8B9BB4]">
                              <span>
                                {item.foldersFound} folder{item.foldersFound === 1 ? '' : 's'}
                              </span>
                              <span
                                className={
                                  item.matchesLoaded > 0
                                    ? 'font-bold text-[#10B981]'
                                    : 'text-[#8B9BB4]'
                                }
                              >
                                {item.matchesLoaded} chat{item.matchesLoaded === 1 ? '' : 's'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Add Custom Folder Form */}
                <form onSubmit={(e) => void handleAdd(e)} className="space-y-2">
                  <label
                    htmlFor="cc-custom-folder-path"
                    className="font-display block text-[11px] font-bold tracking-widest text-[#8B9BB4] uppercase"
                  >
                    ADD CUSTOM LOG FOLDER
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id="cc-custom-folder-path"
                      type="text"
                      value={folderInput}
                      onChange={(e) => setFolderInput(e.target.value)}
                      placeholder="Paste full folder path (e.g. C:\logs\my-agent-sessions)"
                      className="font-mono-tech min-w-0 flex-1 border border-[#222B3C] bg-[#0B0E14] px-3 py-2 text-xs text-[#F8FAFC] placeholder-[#8B9BB4]/60 focus:border-[#00F0FF] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={submitting || !folderInput.trim()}
                      className="chamfer-btn font-display inline-flex shrink-0 items-center justify-center gap-1.5 border border-[#00F0FF] bg-[#00F0FF]/15 px-4 py-2 text-xs font-bold tracking-wider text-[#00F0FF] uppercase transition-colors hover:bg-[#00F0FF] hover:text-[#0B0E14] disabled:opacity-40"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      ADD FOLDER
                    </button>
                  </div>
                </form>

                {error && (
                  <div className="border border-[#FF3B5C]/50 bg-[#FF3B5C]/12 px-3 py-2 text-[#FCA5A5]">
                    {error}
                  </div>
                )}

                {statusMessage && (
                  <div className="border border-[#10B981]/50 bg-[#10B981]/12 px-3 py-2 text-[#10B981]">
                    {statusMessage}
                  </div>
                )}

                {/* Custom Folders List */}
                <div className="space-y-2">
                  <div className="font-display text-[11px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                    CUSTOM FOLDERS ({payload?.customFolders.length ?? 0})
                  </div>
                  {loading ? (
                    <div className="h-14 animate-pulse border border-[#222B3C] bg-[#0B0E14]" />
                  ) : !payload || payload.customFolders.length === 0 ? (
                    <div className="border border-[#222B3C] bg-[#0B0E14]/70 px-3 py-2.5 text-[11px] text-[#8B9BB4]">
                      No custom folders added yet. Add any folder containing Claude, Codex, Gemini,
                      or Cursor transcripts.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {payload.customFolders.map((folder) => (
                        <div
                          key={folder.id}
                          className="flex items-center justify-between gap-3 border border-[#222B3C] bg-[#0B0E14] px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-display border border-[#A78BFA]/50 bg-[#A78BFA]/15 px-1.5 py-0 text-[9px] font-bold tracking-wider text-[#C4B5FD] uppercase">
                                {folder.agent}
                              </span>
                              <span
                                className={`font-display px-1.5 py-0 text-[9px] font-bold tracking-wider uppercase ${
                                  folder.exists
                                    ? 'bg-[#10B981]/15 text-[#10B981]'
                                    : 'bg-[#FF3B5C]/15 text-[#FF3B5C]'
                                }`}
                              >
                                {folder.exists ? 'FOUND' : 'NOT FOUND'}
                              </span>
                            </div>
                            <div className="font-mono-tech mt-1 truncate text-[11px] text-[#F8FAFC]">
                              {folder.displayPath}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleRemove(folder.path)}
                            className="font-display inline-flex shrink-0 items-center gap-1 border border-[#FF3B5C]/50 bg-[#FF3B5C]/10 px-2.5 py-1 text-[10px] font-bold tracking-wider text-[#FF3B5C] uppercase transition-colors hover:bg-[#FF3B5C] hover:text-[#0B0E14] disabled:opacity-40"
                          >
                            <Trash2 className="h-3 w-3" />
                            REMOVE
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Auto-Discovered Default Agent Folders */}
                <div className="space-y-2">
                  <div className="font-display text-[11px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                    AUTO-DISCOVERED AGENT FOLDERS ({payload?.defaultFolders.length ?? 0})
                  </div>
                  {loading ? (
                    <div className="h-24 animate-pulse border border-[#222B3C] bg-[#0B0E14]" />
                  ) : (
                    <div className="space-y-1.5">
                      {(payload?.defaultFolders ?? []).map((folder) => (
                        <div
                          key={folder.id}
                          className="flex items-center justify-between gap-3 border border-[#222B3C]/80 bg-[#0B0E14]/85 px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-display border border-[#00F0FF]/40 bg-[#00F0FF]/10 px-1.5 py-0 text-[9px] font-bold tracking-wider text-[#00F0FF] uppercase">
                                {folder.agent}
                              </span>
                              <span className="font-mono-tech truncate text-[11px] text-[#CBD5E1]">
                                {folder.displayPath}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`font-display shrink-0 border px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase ${
                              folder.exists
                                ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]'
                                : 'border-[#222B3C] bg-[#121722] text-[#8B9BB4]'
                            }`}
                          >
                            {folder.exists ? 'FOUND' : 'NOT FOUND'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Footer */}
          <footer className="flex shrink-0 items-center justify-between border-t border-[#222B3C] bg-[#121722] px-5 py-2.5">
            <span className="font-mono-tech text-[10px] text-[#8B9BB4]">
              {streamerMode
                ? 'Private Mode hides real OS usernames & paths.'
                : 'Showing full local folder paths.'}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="chamfer-sm font-display border border-[#00F0FF] bg-[#00F0FF]/15 px-4 py-1 text-xs font-bold tracking-widest text-[#00F0FF] uppercase transition-colors hover:bg-[#00F0FF] hover:text-[#0B0E14]"
            >
              DONE
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
}
