"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// The dashboard owns one overlay target outside local tables, cards, and
// container-query workspaces. React context and draft state stay with the caller.
export const SheetHostContext = createContext<HTMLElement | null | undefined>(undefined);

export function RightSheetHost({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  return <SheetHostContext.Provider value={host}>
    {children}
    <div ref={setHost} data-right-sheet-host />
  </SheetHostContext.Provider>;
}

/** Keep existing fixed overlays out of clipped workspaces without changing their UI. */
export function RightSheetLayer({ children }: { children: ReactNode }) {
  const host = useContext(SheetHostContext);
  if (host === null) return null;
  return host ? createPortal(children, host) : children;
}
