import { useEffect, useState } from "react";

/** Characters per second when nothing is waiting. */
const BASE_SPEED = 60;
/** Seconds to work off a backlog, so a long reply never lags far behind. */
const CATCH_UP = 1.2;

/** Models send text in big uneven chunks. This lets it out at a steady pace.
 *  Text that was already complete when first seen shows straight away. */
export function useSmoothText(text: string, live: boolean): string {
  const [shown, setShown] = useState(live ? 0 : text.length);
  const typing = shown < text.length;

  useEffect(() => {
    if (!typing) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let last = performance.now();
    let at = shown;
    let frame = requestAnimationFrame(function step(now) {
      const speed = Math.max(BASE_SPEED, (text.length - at) / CATCH_UP);
      at = still ? text.length : Math.min(text.length, at + (speed * (now - last)) / 1000);
      last = now;
      setShown(Math.floor(at));
      if (at < text.length) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
    // Restarts from wherever it got to when more text arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, typing]);

  return typing ? text.slice(0, shown) : text;
}
