"use client";

import { useRef, useState } from "react";
import { useCanvasStore, type GenerateTarget } from "@/store/canvas-store";
import { useCopilotStore } from "@/store/copilot-store";
import { isActive } from "@/lib/copilot/protocol";
import { SparkIcon } from "./SparkIcon";

const PROMPT_WIDTH = 340;
const PROMPT_HEIGHT = 108;
// Smaller drags are treated as a click.
const MIN_REGION = 12;

type Point = { x: number; y: number };

const rectOf = (a: Point, b: Point) => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
});

/** The Generate tool: click a spot or drag a region anywhere on the canvas,
 *  including over existing items, then say what should go there. The canvas
 *  fills the window, so client coordinates are canvas-local ones. */
export function GenerateLayer() {
  const active = useCanvasStore((s) => s.activeTool === "generate" && !s.readOnly);
  const target = useCanvasStore((s) => s.generateTarget);
  const viewport = useCanvasStore((s) => s.viewport);
  const zoomAt = useCanvasStore((s) => s.zoomAt);
  const start = useRef<Point | null>(null);
  const [drag, setDrag] = useState<ReturnType<typeof rectOf> | null>(null);

  const commit = (end: Point) => {
    if (!start.current) return;
    const rect = rectOf(start.current, end);
    start.current = null;
    setDrag(null);
    const click = rect.width < MIN_REGION && rect.height < MIN_REGION;
    const world: GenerateTarget = {
      x: (rect.x - viewport.x) / viewport.scale,
      y: (rect.y - viewport.y) / viewport.scale,
      width: click ? 0 : rect.width / viewport.scale,
      height: click ? 0 : rect.height / viewport.scale,
    };
    const store = useCanvasStore.getState();
    // Whatever the region covers becomes context for the prompt.
    store.selectNodes(
      Object.values(store.nodes)
        .filter(
          (n) =>
            n.x <= world.x + world.width &&
            n.x + n.width >= world.x &&
            n.y <= world.y + world.height &&
            n.y + n.height >= world.y,
        )
        .map((n) => n.id),
    );
    store.setGenerateTarget(world);
    store.setActiveTool("select");
  };

  const region = target
    ? {
        x: target.x * viewport.scale + viewport.x,
        y: target.y * viewport.scale + viewport.y,
        width: target.width * viewport.scale,
        height: target.height * viewport.scale,
      }
    : drag;

  return (
    <>
      {active && (
        <div
          className="absolute inset-0 cursor-crosshair touch-none"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            if (start.current) {
              setDrag(rectOf(start.current, { x: e.clientX, y: e.clientY }));
            }
          }}
          onPointerUp={(e) => commit({ x: e.clientX, y: e.clientY })}
          onPointerCancel={() => {
            start.current = null;
            setDrag(null);
          }}
          onWheel={(e) => zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY)}
        />
      )}
      {region && (region.width > 0 || region.height > 0) && (
        <div
          aria-hidden
          className="pointer-events-none absolute rounded-xl border border-dashed border-sky-500 bg-sky-400/10 dark:border-[#7ad7ff]/80"
          style={{
            left: region.x,
            top: region.y,
            width: region.width,
            height: region.height,
          }}
        />
      )}
      {target && region && (
        <GeneratePrompt
          key={`${target.x},${target.y}`}
          target={target}
          left={region.x + region.width / 2 - PROMPT_WIDTH / 2}
          top={region.height > 0 ? region.y + region.height + 10 : region.y}
        />
      )}
    </>
  );
}

function GeneratePrompt({
  target,
  left,
  top,
}: {
  target: GenerateTarget;
  left: number;
  top: number;
}) {
  const [draft, setDraft] = useState("");
  const setTarget = useCanvasStore((s) => s.setGenerateTarget);
  const setCopilotOpen = useCanvasStore((s) => s.setCopilotOpen);
  const contextCount = useCanvasStore((s) => s.selectedNodeIds.length);
  const busy = useCopilotStore((s) => s.entries.some(isActive));
  const send = useCopilotStore((s) => s.send);

  const submit = () => {
    if (!draft.trim()) return;
    send(draft, target);
    setTarget(null);
    setCopilotOpen(true);
  };

  const clamp = (v: number, size: number, max: number) =>
    Math.max(12, Math.min(v, max - size - 12));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      style={{
        width: `min(${PROMPT_WIDTH}px, calc(100vw - 24px))`,
        left: clamp(left, PROMPT_WIDTH, window.innerWidth),
        top: clamp(top, PROMPT_HEIGHT, window.innerHeight - 72),
      }}
      className="absolute z-[70] rounded-2xl border border-sky-500 bg-[var(--surface-97)] p-2 dark:border-[#7ad7ff]/60 shadow-[0_22px_60px_-20px_rgba(0,0,0,0.55)] backdrop-blur-xl"
    >
      <textarea
        autoFocus
        rows={2}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setTarget(null);
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        aria-label="What should Copilot generate here?"
        placeholder={
          contextCount > 0
            ? "What should Copilot make from this?"
            : "A mind map, a flowchart, a plan…"
        }
        style={{ outline: "none" }}
        className="w-full resize-none bg-transparent px-2 py-1.5 text-[13px] leading-relaxed text-[var(--ink-1)] placeholder:text-[var(--ink-3)]"
      />
      <div className="flex items-center justify-between gap-2 pl-2">
        <span className="text-[11px] text-[var(--ink-3)]">
          {busy
            ? "Copilot is busy, so this will queue"
            : contextCount > 0
              ? `Using ${contextCount} ${contextCount === 1 ? "item" : "items"} as context`
              : "Esc to cancel"}
        </span>
        <button
          type="submit"
          disabled={!draft.trim()}
          className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#7ad7ff] dark:text-[#08222e] dark:hover:bg-[#a5e4ff] pointer-coarse:min-h-[44px]"
        >
          <SparkIcon />
          Generate
        </button>
      </div>
    </form>
  );
}
