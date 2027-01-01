"use client";

import { useContext, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

import styles from "./right-sheet.module.css";
import { SheetHostContext } from "./right-sheet-host";

const openPanels: symbol[] = [];
let originalOverflow = "";

interface RightSheetProps {
  className?: string;
  covered?: boolean;
  presentation?: "side" | "centered";
  compact?: boolean;
  fitContent?: boolean;
  fixedHeight?: boolean;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  maxHeight?: number;
  labelledById?: string;
  closeOnEscape?: boolean;
  onEscape?: () => void;
  /** Existing caller already portals outside the workspace to document.body. */
  useDashboardHost?: boolean;
}

export function RightSheet({
  className = "",
  covered = false,
  presentation = "side",
  open,
  onClose,
  children,
  width = 460,
  maxHeight = 900,
  compact = false,
  fitContent = false,
  fixedHeight = false,
  labelledById,
  closeOnEscape = true,
  onEscape,
  useDashboardHost = true,
}: RightSheetProps) {
  const centered = presentation === "centered";
  const dashboardHost = useContext(SheetHostContext);
  const host = useDashboardHost ? dashboardHost : undefined;
  const ready = host !== null;
  const token = useRef(Symbol("sheet"));
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;
  const closeOnEscapeRef = useRef(closeOnEscape);
  closeOnEscapeRef.current = closeOnEscape;
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ready || !open || (!compact && !centered)) return;
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const focusable = () => Array.from(panel?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') ?? []).filter(el => el.getClientRects().length > 0);
    (focusable()[0] ?? panel)?.focus({ preventScroll: true });
    function trap(event: KeyboardEvent) {
      if (event.key !== "Tab" || openPanels.at(-1) !== token.current) return;
      if (event.target instanceof Element && event.target.closest("[data-right-sheet]") !== panel?.closest("[data-right-sheet]")) return;
      const items = focusable();
      const first = items[0], last = items[items.length - 1];
      if (!first) { event.preventDefault(); panel?.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    panel?.addEventListener("keydown", trap);
    return () => { panel?.removeEventListener("keydown", trap); previous?.focus({ preventScroll: true }); };
  }, [ready, open, compact, centered]);
  useEffect(() => {
    if (!ready || !open) return;
    const id = token.current;
    if (!openPanels.length) originalOverflow = document.body.style.overflow;
    openPanels.push(id);
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (openPanels.at(-1) !== id || !closeOnEscapeRef.current || e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      (escapeRef.current ?? closeRef.current)();
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const index = openPanels.indexOf(id);
      if (index >= 0) openPanels.splice(index, 1);
      if (!openPanels.length) document.body.style.overflow = originalOverflow;
    };
  }, [ready, open]);

  if (!ready) return null;
  const sheet = (
    <div
      data-right-sheet
      onClickCapture={event => {
        if (event.detail === 0 || !className.split(" ").includes("fitness-management-editor")) return;
        const summary = (event.target as HTMLElement).closest("summary");
        if (summary) summary.blur();
      }}
      data-presentation={presentation}
      inert={!open || covered}
      style={centered ? { top: 0, right: 0 } : undefined}
      aria-hidden={!open || covered}
      className={`${className} fixed inset-0 ${centered ? "z-[80]" : compact ? "z-[70]" : "z-50"} ${
        open ? "pointer-events-auto" : "pointer-events-none"
      }`}
    >
      <div
        onClick={() => { if (openPanels.at(-1) === token.current) onClose(); }}
        className={`absolute inset-0 bg-earth-900/30 transition-opacity duration-200 ${
          open ? "opacity-100" : "opacity-0"
        }`}
      />
      <aside
        data-compact={compact || undefined}
        data-fit-content={fitContent || undefined}
        data-fixed-height={fixedHeight || undefined}
        ref={panelRef}
        tabIndex={compact || centered ? -1 : undefined}
        role="dialog"
        aria-modal={!covered}
        aria-labelledby={labelledById}
        style={centered ? { "--sheet-width": `${width}px`, "--sheet-max-height": `${maxHeight}px` } as CSSProperties : { width }}
        className={`${styles.panel} ${centered ? styles.centered : styles.side} ${styles.mobileScrollable} flex flex-col ${compact ? "border-l border-earth-200 border-t-4 border-t-secondary-500 [&>header]:bg-primary-50 [&>footer]:bg-earth-50" : ""} bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_8px_40px_rgba(20,24,31,0.15)] transition-transform duration-200 ${
          centered ? (open ? "visible" : "invisible") : (open ? "translate-x-0" : "translate-x-full")
        }`}
      >
        {children}
      </aside>
    </div>
  );
  return host ? createPortal(sheet, host) : sheet;
}
