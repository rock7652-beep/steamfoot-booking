// Run from the repo root: node scripts/qa/reminder-reduction-browser.mjs (QA_OUTPUT=dir)
// Synthetic reminder-center reduction QA (before/after). All backend imports and network requests are blocked;
// screenshots and results are local evidence for layout/interaction, not production business acceptance.
import { build } from "esbuild";
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = process.cwd(), output = process.env.QA_OUTPUT || "/tmp/reminder-reduction-qa";
mkdirSync(output, { recursive: true });
await build({
  entryPoints: ["scripts/qa/reminder-reduction-fixture.tsx"], bundle: true, format: "iife", jsx: "automatic",
  outfile: path.join(output, "fixture.js"), define: { "process.env.NODE_ENV": '"development"' }, alias: { "@": path.join(root, "src") },
  plugins: [{ name: "isolated", setup(builder) {
    builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "qa" }));
    builder.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "qa" }));
    builder.onResolve({ filter: /(?:^|\/)app-link$/ }, () => ({ path: "link", namespace: "qa" }));
    builder.onResolve({ filter: /^@\/server\// }, args => ({ path: path.join(root, "src", args.path.slice(2) + ".ts"), namespace: "blocked-server" }));
    builder.onLoad({ filter: /.*/, namespace: "blocked-server" }, args => {
      const names = [...readFileSync(args.path, "utf8").matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(\w+)/g)].map(m => m[1]);
      return { contents: names.map(n => `export const ${n} = () => {throw new Error("Backend calls forbidden in synthetic QA")};`).join("\n"), loader: "js" };
    });
    builder.onLoad({ filter: /.*/, namespace: "qa" }, args => args.path === "navigation"
      ? { contents: `export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({push(){},replace(){},refresh(){}});`, loader: "js", resolveDir: root }
      : { contents: `import {createElement} from 'react';const Link=({children,prefetch,scroll,...p})=>createElement('a',p,children);export default Link;export const AppLink=Link;export const useLinkStatus=()=>({pending:false});`, loader: "js", resolveDir: root });
  } }],
});
const css = await postcss([tailwind({ base: root })]).process(readFileSync("src/app/globals.css", "utf8"), { from: path.join(root, "src/app/globals.css") });
writeFileSync(path.join(output, "fixture.css"), css.css + "\n" + readFileSync(path.join(output, "fixture.css"), "utf8"));

const SIZES = [["desktop-1366", 1366, 900], ["ipad-landscape", 1024, 768], ["ipad-portrait", 768, 1024], ["phone-390", 390, 844]];
const VIEWS = ["steam", "course", "music", "beauty", "manager", "manager-report", "coach", "technician"];
const results = [], failures = [];
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const page = await browser.newPage();
  page.on("pageerror", e => failures.push(e.message));
  await page.route("**/*", route => route.request().url().startsWith("http://synthetic.invalid/")
    ? route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body class="bg-earth-50"><div id="root"></div></body></html>' })
    : (failures.push("Unexpected network: " + route.request().url()), route.abort()));
  for (const view of VIEWS) for (const [name, w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("http://synthetic.invalid/reminders?view=" + view);
    await page.addStyleTag({ path: path.join(output, "fixture.css") });
    await page.addScriptTag({ path: path.join(output, "fixture.js") });
    await page.getByText("合成資料").waitFor();
    if (view === "manager" || view === "manager-report") await page.locator("main article button, main article summary").first().click().catch(() => {});
    await page.waitForTimeout(150);
    const m = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        switches: document.querySelectorAll('[role="switch"], input[type="checkbox"][role="switch"]').length,
        previewActions: [...document.querySelectorAll("summary, button")].filter(e => /預覽/.test(e.textContent ?? "")).length,
        addFriendRow: text.includes("加入好友歡迎訊息"), bindingReplyRow: text.includes("綁定成功／失敗提示"),
        manageButton: [...document.querySelectorAll("button")].some(b => b.textContent?.includes("管理方案")),
        height: document.documentElement.scrollHeight, overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    if (m.overflowX) failures.push(`${view}/${name}: horizontal overflow`);
    results.push({ view, size: name, ...m });
    await page.screenshot({ path: path.join(output, `${view}-${name}.png`), fullPage: true });
  }
} finally { await browser.close(); }
writeFileSync(path.join(output, "results.json"), JSON.stringify({ results, failures }, null, 1));
console.log(JSON.stringify(results.filter(r => r.size === "desktop-1366"), null, 0));
if (failures.length) { console.error(failures); process.exit(1); }
console.log(`OK ${results.length} renders → ${output}`);
