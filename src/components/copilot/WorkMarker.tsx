"use client";

import { boundsOf } from "@/lib/ai/layout";
import { useCanvasStore } from "@/store/canvas-store";
import { useCopilotStore } from "@/store/copilot-store";
import { SparkIcon } from "./SparkIcon";

const PAD = 20;

/** Shows everyone where Copilot is working right now, and for whom. Lives in
 *  canvas coordinates; the label keeps its size at any zoom. */
export function WorkMarker() {
  const running = useCopilotStore((s) => s.entries.find((e) => e.status === "running"));
  const nodes = useCanvasStore((s) => s.nodes);
  const scale = useCanvasStore((s) => s.viewport.scale);
  if (!running) return null;

  const items = running.touched.map((id) => nodes[id]).filter(Boolean);
  const box = items.length > 0 ? boundsOf(items) : null;
  return (
    <div
      data-export-skip
      className="pointer-events-none absolute z-10"
      style={
        box
          ? {
              left: box.x - PAD,
              top: box.y - PAD,
              width: box.width + PAD * 2,
              height: box.height + PAD * 2,
              border: `${2 / scale}px dashed ${running.authorColor}`,
              borderRadius: 16,
            }
          : { left: running.at.x, top: running.at.y }
      }
    >
      <span
        className="absolute left-0 flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-soft)] bg-[var(--bg-elev)] px-2.5 py-1.5 text-[11px] text-[var(--ink-1)] shadow-lg motion-safe:animate-pulse"
        style={{
          transform: `scale(${1 / scale})`,
          transformOrigin: "bottom left",
          bottom: "100%",
          marginBottom: 8 / scale,
        }}
      >
        <span style={{ color: running.authorColor }}>
          <SparkIcon />
        </span>
        Copilot for {running.authorName}
      </span>
    </div>
  );
}
