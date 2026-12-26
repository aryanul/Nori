"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

type Props = {
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
};

/** Mount to open. The native element brings the focus trap, Esc and inertness. */
export function Dialog({ title, description, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // Canvas shortcuts listen on window; typing in here isn't for them.
      onKeyDown={(e) => e.nativeEvent.stopPropagation()}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-auto w-[min(560px,calc(100vw-24px))] rounded-2xl border border-[var(--border-soft)] bg-[var(--bg-elev)] p-0 text-[var(--ink-1)] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.55)] backdrop:bg-black/50 backdrop:backdrop-blur-sm"
    >
      <div className="flex max-h-[min(720px,calc(100dvh-48px))] flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-[var(--border-faint)] py-4 pl-5 pr-3">
          <div>
            <h2 className="text-[15px] font-semibold">{title}</h2>
            {description && (
              <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-md p-2 text-[var(--ink-3)] transition-colors hover:bg-[var(--pane-2)] hover:text-[var(--ink-1)] pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </header>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </dialog>,
    document.body,
  );
}

export const primaryButton =
  "rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#7ad7ff] dark:text-[#08222e] dark:hover:bg-[#a5e4ff] pointer-coarse:min-h-[44px]";
export const secondaryButton =
  "rounded-lg border border-[var(--border-soft)] px-2.5 py-1 text-[11px] text-[var(--ink-2)] transition-colors hover:bg-[var(--pane-2)] hover:text-[var(--ink-1)] disabled:cursor-default disabled:text-[var(--ink-3)] disabled:hover:bg-transparent pointer-coarse:min-h-[44px]";
export const textField =
  "w-full rounded-lg border border-[var(--border-default)] bg-[var(--pane-1)] px-2.5 py-1.5 text-[13px] text-[var(--ink-1)] placeholder:text-[var(--ink-3)]";
