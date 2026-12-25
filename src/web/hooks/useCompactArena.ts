import { useCallback, useEffect, useRef, useState } from 'react';

interface DocumentPictureInPicture {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

export function useCompactArena() {
  const [compact, setCompact] = useState(false);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const pipRef = useRef<Window | null>(null);
  const requestRef = useRef(0);

  const close = useCallback(() => {
    requestRef.current += 1;
    const popup = pipRef.current;
    pipRef.current = null;
    popup?.close();
    setPipWindow(null);
    setCompact(false);
  }, []);

  const open = useCallback(async () => {
    setCompact(true);
    const request = ++requestRef.current;
    const api = (
      window as Window & {
        documentPictureInPicture?: DocumentPictureInPicture;
      }
    ).documentPictureInPicture;
    if (!api) return;

    let popup: Window | undefined;
    try {
      popup = await api.requestWindow({ width: 560, height: 410 });
      if (request !== requestRef.current) {
        popup.close();
        return;
      }
      const doc = popup.document;
      doc.title = 'ClutchCast Mini Arena';
      doc.documentElement.className = document.documentElement.className;
      for (const style of document.querySelectorAll('link[rel="stylesheet"], style')) {
        const copy = style.cloneNode(true);
        if (style instanceof HTMLLinkElement && copy instanceof HTMLLinkElement)
          copy.href = style.href;
        doc.head.append(copy);
      }
      pipRef.current = popup;
      popup.addEventListener(
        'pagehide',
        () => {
          if (pipRef.current !== popup) return;
          pipRef.current = null;
          setPipWindow(null);
        },
        { once: true },
      );
      setPipWindow(popup);
    } catch {
      popup?.close();
    }
  }, []);

  useEffect(
    () => () => {
      requestRef.current += 1;
      const popup = pipRef.current;
      pipRef.current = null;
      popup?.close();
    },
    [],
  );

  return { compact, pipWindow, open, close };
}
