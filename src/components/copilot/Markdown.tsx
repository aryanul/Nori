"use client";

import { memo } from "react";
import { Streamdown } from "streamdown";

/** Renders a reply as it streams in, closing half-written markdown on the way.
 *  Replies can echo text from the canvas, so pictures (which load without a
 *  click) and raw HTML are out, and links show their address before opening. */
export const Markdown = memo(function Markdown({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) {
  return (
    <Streamdown
      animated
      isAnimating={streaming}
      controls={false}
      skipHtml
      disallowedElements={["img"]}
      className="copilot-markdown text-[13px] leading-relaxed text-[var(--ink-2)]"
    >
      {text}
    </Streamdown>
  );
});
