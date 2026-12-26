"use client";

import { useDeferredValue, useMemo } from "react";
import { useCanvasStore, nodeCenter } from "@/store/canvas-store";
import { routeConnections, toPath } from "@/lib/canvas/router";

const WORLD = 100_000;

export function ConnectionsLayer() {
  const nodes = useCanvasStore((s) => s.nodes);
  const connections = useCanvasStore((s) => s.connections);
  const pending = useCanvasStore((s) => s.pendingConnection);
  const selectedConnectionId = useCanvasStore((s) => s.selectedConnectionId);
  const selectConnection = useCanvasStore((s) => s.selectConnection);

  // Routing a big canvas takes a while, so let a drag get ahead of it.
  const settled = useDeferredValue(nodes);
  const routes = useMemo(() => routeConnections(settled, connections), [settled, connections]);

  return (
    <svg
      className="pointer-events-none absolute text-[var(--ink-2)]"
      style={{
        left: -WORLD / 2,
        top: -WORLD / 2,
        width: WORLD,
        height: WORLD,
        overflow: "visible",
      }}
      viewBox={`${-WORLD / 2} ${-WORLD / 2} ${WORLD} ${WORLD}`}
      shapeRendering="geometricPrecision"
    >
      <defs>
        <marker
          id="nori-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
        </marker>
        <marker
          id="nori-arrow-selected"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(122, 215, 255, 0.98)" />
        </marker>
        <marker
          id="nori-arrow-pending"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(125, 211, 252, 0.9)" />
        </marker>
      </defs>

      {Object.values(connections).map((c) => {
        const route = routes.get(c.id);
        if (!route) return null;
        const isSelected = selectedConnectionId === c.id;
        const d = toPath(route);
        return (
          <g
            key={c.id}
            data-connection-id={c.id}
            data-from-id={c.fromNodeId}
            data-to-id={c.toNodeId}
            className="pointer-events-auto cursor-pointer"
          >
            {/* Wide invisible hit-target for clicks. Non-scaling so it stays
                clickable at any zoom level. */}
            <path
              d={d}
              fill="none"
              stroke="transparent"
              strokeWidth={16}
              vectorEffect="non-scaling-stroke"
              onPointerDown={(e) => {
                e.stopPropagation();
                selectConnection(c.id);
              }}
            />
            {/* Visible stroke. `non-scaling-stroke` keeps it at exact device
                pixel width regardless of the parent transform's scale — the
                old behaviour was sub-pixel aliasing on zoom-out, which read
                as a blurry glow especially over busy frame surfaces. */}
            <path
              d={d}
              fill="none"
              stroke={
                isSelected ? "rgba(122, 215, 255, 0.98)" : "currentColor"
              }
              strokeWidth={isSelected ? 2.5 : 1.6}
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              strokeLinejoin="round"
              markerEnd={
                isSelected ? "url(#nori-arrow-selected)" : "url(#nori-arrow)"
              }
            />
          </g>
        );
      })}

      {pending &&
        nodes[pending.fromNodeId] &&
        (() => {
          const from = nodeCenter(nodes[pending.fromNodeId]);
          // Pending line has no real target node, just a cursor point.
          // Use a light tension along the direction of travel.
          const dx = pending.toX - from.x;
          const dy = pending.toY - from.y;
          const len = Math.hypot(dx, dy);
          const mag = len > 0.5 ? Math.max(40, Math.min(180, len * 0.35)) : 0;
          const ux = len > 0 ? dx / len : 0;
          const uy = len > 0 ? dy / len : 0;
          const c1x = from.x + ux * mag;
          const c1y = from.y + uy * mag;
          const c2x = pending.toX - ux * mag;
          const c2y = pending.toY - uy * mag;
          const d = `M ${from.x} ${from.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${pending.toX} ${pending.toY}`;
          return (
            <path
              d={d}
              fill="none"
              stroke="rgba(125, 211, 252, 0.95)"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              strokeDasharray="6 5"
              strokeLinecap="round"
              markerEnd="url(#nori-arrow-pending)"
            />
          );
        })()}
    </svg>
  );
}
