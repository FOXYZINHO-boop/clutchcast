import { useState } from 'react';
import { isValidClipTrim, setClipTrimMarker, type ClipTrimRange } from '../utils/clipTrim.js';

export function useClipTrim(clipScope: string, durationMs: number) {
  const [selection, setSelection] = useState<{ scope: string; range: ClipTrimRange | null }>({
    scope: clipScope,
    range: null,
  });
  // Discard markers when switching replay/timeline, including switching back later.
  if (selection.scope !== clipScope) setSelection({ scope: clipScope, range: null });

  const range =
    selection.scope === clipScope && selection.range && isValidClipTrim(selection.range, durationMs)
      ? selection.range
      : null;

  const setMarker = (marker: 'in' | 'out', timeMs: number) => {
    setSelection((previous) => ({
      scope: clipScope,
      range: setClipTrimMarker(
        previous.scope === clipScope ? previous.range : null,
        marker,
        timeMs,
        durationMs,
      ),
    }));
  };

  return {
    range,
    setIn: (timeMs: number) => setMarker('in', timeMs),
    setOut: (timeMs: number) => setMarker('out', timeMs),
    clear: () => setSelection({ scope: clipScope, range: null }),
  };
}
