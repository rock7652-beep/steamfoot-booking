import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import EntryLoading from "@/app/(liff)/loading";
import PageLoading from "@/app/(liff)/liff/loading";
import { liffMessages } from "@/lib/liff/messages";

it("streams a public fallback above the async LIFF layout with a script-free retry", () => {
  vi.stubGlobal("React", React);
  try {
    for (const boundary of [EntryLoading, PageLoading]) {
      const html = renderToStaticMarkup(createElement(boundary));
      expect(html).toContain('role="status"');
      expect(html).toContain(liffMessages.shell.initializing);
      expect(html).toContain('href=""');
      expect(html).toContain(liffMessages.shell.reloadEntry);
      expect(html).not.toMatch(/<script|idToken|customerId|liff\.state/);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
