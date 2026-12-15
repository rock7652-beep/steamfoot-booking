import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { expect, it } from "vitest";
import { hqOperationGuideIds, operationGuides } from "@/lib/operation-guide";
import type { OperationGuide } from "@/lib/operation-guide-types";

function invalidMetadata(g: OperationGuide) {
  return typeof g.publicHelp !== "boolean" || !g.sources.length || !g.modules.length ||
    g.verification !== "source-reviewed" || !g.steps.length ||
    [g.id, g.title, g.path, g.answer, ...g.steps].some(s => !s.trim()) ||
    (g.publicHelp && hqOperationGuideIds.some(id => id === g.id)) ||
    (g.publicStepLimit !== undefined && (!g.publicHelp || !Number.isInteger(g.publicStepLimit) ||
      g.publicStepLimit < 0 || g.publicStepLimit > g.steps.length));
}

it("requires an explicit audience and complete instructions for each active guide", () => {
  expect(new Set(operationGuides.map(g => g.id)).size).toBe(operationGuides.length);
  expect(operationGuides.filter(invalidMetadata).map(g => g.id)).toEqual([]);
  const example = operationGuides[0];
  expect(invalidMetadata({ ...example, publicHelp: undefined })).toBe(true);
  expect(invalidMetadata({ ...example, id: hqOperationGuideIds[0], publicHelp: true })).toBe(true);
  expect(invalidMetadata({ ...example, publicHelp: true, publicStepLimit: -1 })).toBe(true);
});

function impact(guides: OperationGuide[], changed: string[], tracked: Set<string>) {
  const index = new Map<string, Set<string>>();
  for (const guide of guides) {
    for (const file of guide.sources) {
      const ids = index.get(file) ?? new Set<string>();
      ids.add(guide.id);
      index.set(file, ids);
    }
  }
  const missing = [...index.keys()].filter(file => !tracked.has(file));
  const related = new Set<string>();
  const unmapped: string[] = [];
  for (const file of changed) {
    const ids = index.get(file);
    if (ids) ids.forEach(id => related.add(id));
    else if (tracked.has(file) && /^src\/(?:app\/(?:\(dashboard\)\/dashboard|hq)|components\/(?:admin|hq|beauty|courses?|dashboard))\/.*\.tsx?$/.test(file))
      unmapped.push(file);
  }
  return { missing, related: [...related].sort(), unmapped };
}

it("identifies changed sources, removed references and uncovered admin screens", () => {
  const file = "src/components/admin/calendar.tsx";
  const page = "src/app/(dashboard)/dashboard/new/page.tsx";
  const removed = "src/lib/deleted.ts";
  const example = { ...operationGuides[0], sources: [file, removed] };
  expect(impact([example], [page, file, removed, "src/app/member/page.tsx"], new Set([file, page, "src/app/member/page.tsx"])))
    .toEqual({ missing: [removed], related: [example.id], unmapped: [page] });
});

// The PR job has full history. Local runs and shallow baseline jobs only run the invariant tests.
const base = process.env.GUIDE_PR_BASE;
const head = process.env.GUIDE_PR_HEAD;
it.runIf(base && head)("compares guide sources with the PR and reports outstanding human review", () => {
  for (const ref of [base, head]) expect(ref).toMatch(/^[0-9a-f]{40}$/);
  const paths = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).split("\0").filter(Boolean);
  const tracked = new Set(paths("ls-tree", "-rz", "--name-only", "HEAD"));
  const changed = paths("diff", "--no-renames", "--name-only", "-z", base + "..." + head, "--");
  const { missing, related, unmapped } = impact(operationGuides, changed, tracked);
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9_./()\[\]-]/g, "_");
  const lines = [
    "### 操作指南與 AI 客服",
    "共 " + operationGuides.length + " 篇，可公開教學 " + operationGuides.filter(g => g.publicHelp).length + " 篇。",
    "來源有變動，請核對操作路徑、步驟與權限（" + related.length + "） " + related.map(safe).join("、"),
    "未對應指南的後台檔案（" + unmapped.length + "），請判斷是否需要新增指南。",
    ...unmapped.map(file => "- " + safe(file)),
    "失效的來源（" + missing.length + "）",
    ...missing.map(file => "- " + safe(file)),
    "檔案差異只能定位待查項目，實際操作仍需情境驗收。",
  ];
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
  expect(missing).toEqual([]);
});
