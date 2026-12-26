"use client";

import { useEffect, useRef } from "react";
import { useCanvasStore } from "@/store/canvas-store";
import { useRealtime } from "@/hooks/use-realtime";
import { InfiniteCanvas } from "@/components/canvas/InfiniteCanvas";
import { Toolbar } from "@/components/ui/Toolbar";
import { PresenceBar } from "@/components/ui/PresenceBar";
import { UserMenu } from "@/components/ui/UserMenu";
import { ShareButton } from "@/components/workspace/ShareButton";
import { ToolPalette } from "@/components/canvas/ToolPalette";
import { ShortcutsHelp } from "@/components/canvas/ShortcutsHelp";
import { CommandPalette } from "@/components/canvas/CommandPalette";
import { ContextMenu } from "@/components/canvas/ContextMenu";
import { ActivityPanel } from "@/components/canvas/ActivityPanel";
import { CopilotPanel } from "@/components/copilot/CopilotPanel";
import { GenerateLayer } from "@/components/copilot/GenerateLayer";
import { WorkspaceHotkeys } from "@/components/workspace/WorkspaceHotkeys";
import { FirstRunTutorial } from "@/components/workspace/FirstRunTutorial";
import { SyncOverlay } from "@/components/workspace/SyncOverlay";
import type { WorkspaceSnapshot } from "@/lib/actions/workspace";
import type { UserIdentity } from "@/types/realtime";

type Props = {
  snapshot: WorkspaceSnapshot;
  self: UserIdentity;
  image: string | null;
};

export function WorkspaceShell({ snapshot, self, image }: Props) {
  const hydrate = useCanvasStore((s) => s.hydrate);
  const zen = useCanvasStore((s) => s.zenMode);
  const setZenMode = useCanvasStore((s) => s.setZenMode);

  useEffect(() => {
    hydrate({
      workspaceId: snapshot.id,
      nodes: snapshot.nodes,
      connections: snapshot.connections,
      threads: snapshot.threads,
      activities: snapshot.activities,
      readOnly: !snapshot.canEdit,
    });
  }, [snapshot, hydrate]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (url.searchParams.has("invite")) {
      url.searchParams.delete("invite");
      window.history.replaceState(null, "", url.pathname + url.search);
    }
  }, []);

  const { peers, publishCursor, status, undo, redo } = useRealtime(
    snapshot.id,
    self,
  );

  // Ref to the world-transform wrapper inside InfiniteCanvas. Used by the
  // ContextMenu so the export helper can capture the right element.
  const worldRef = useRef<HTMLDivElement | null>(null);

  return (
    <main className="relative h-dvh w-dvw overflow-hidden">
      <InfiniteCanvas
        onCursorMove={publishCursor}
        peers={peers}
        self={self}
        worldRef={worldRef}
      />

      {/* Generate tool: pick a spot, then prompt. Sits under the toolbars. */}
      <GenerateLayer />

      {/* Top bar — title, share, presence, user */}
      <div
        hidden={zen}
        className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-4"
      >
        <Toolbar
          workspaceId={snapshot.id}
          workspaceTitle={snapshot.title}
          canEditTitle={snapshot.isOwner}
        />
        <div className="flex items-start gap-2">
          {snapshot.isOwner && snapshot.inviteToken && (
            <ShareButton
              workspaceId={snapshot.id}
              inviteToken={snapshot.inviteToken}
              viewToken={snapshot.viewToken}
            />
          )}
          <PresenceBar self={self} peers={peers} status={status} />
          <UserMenu name={self.name} image={image} />
        </div>
      </div>

      {/* Floating tool palette — bottom center */}
      <div
        hidden={zen}
        className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center"
      >
        <ToolPalette />
      </div>

      {zen && (
        <button
          type="button"
          onClick={() => setZenMode(false)}
          className="absolute right-4 top-4 rounded-lg border border-[var(--border-soft)] bg-[var(--surface-85)] px-3 py-1.5 text-xs text-[var(--ink-3)] opacity-60 backdrop-blur-xl transition-opacity hover:text-[var(--ink-1)] hover:opacity-100 focus-visible:opacity-100 pointer-coarse:min-h-[44px]"
        >
          Exit zen mode
        </button>
      )}

      {/* Keyboard-shortcuts overlay (press ?) */}
      <ShortcutsHelp />

      {/* Cmd+K command palette */}
      <CommandPalette onUndo={undo} onRedo={redo} />

      {/* Right-click context menu (export / delete) */}
      <ContextMenu
        workspaceTitle={snapshot.title}
        worldWrapperRef={worldRef}
      />

      {/* Document-level hotkeys (undo/redo, Cmd+A, Esc, V/C/S/F) */}
      <WorkspaceHotkeys onUndo={undo} onRedo={redo} />

      {/* Floating activity feed (toggle from Toolbar) */}
      <ActivityPanel />

      {/* Copilot sidebar (toggle from Toolbar or Cmd+J) */}
      <CopilotPanel />

      {/* First-run tutorial — once per workspace */}
      <FirstRunTutorial
        workspaceId={snapshot.id}
        templateId={snapshot.templateId}
      />

      {/* Full-screen blocker while the sync server is unreachable. Render's
          free tier cold-starts the WS container; this keeps users from
          editing in a half-connected state. */}
      <SyncOverlay status={status} />
    </main>
  );
}
