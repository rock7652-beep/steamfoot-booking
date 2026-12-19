// Care list (E1 取消後未再預約, E2 shared care notices) on synthetic data in an isolated Vite page.
// No authentication, production routes, business writes or LINE. Run: QA_CHROME=/opt/pw-browsers/chromium node scripts/qa/customer-care-e1e2-browser.mjs
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/postcss";
import { createRequire } from "node:module";
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QA_PLAYWRIGHT_MODULE || "playwright");
const root = process.cwd(), out = path.resolve(process.env.QA_OUTPUT || "/tmp/customer-care-e1e2-browser");
mkdirSync(out, { recursive: true });
const prefix = "\0customer-care-e1e2:";
const actionNames = new Set();
for (const name of readdirSync(path.join(root, "src/server/actions"))) {
  if (!name.endsWith(".ts")) continue;
  for (const match of readFileSync(path.join(root, "src/server/actions", name), "utf8").matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(\w+)/g)) actionNames.add(match[1]);
}
const navigation = `const router={refresh(){},push(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const unstable_rethrow=()=>{};export const redirect=()=>{};`;
const server = await createServer({ root, configFile: false, define: { "process.env": "{}" }, cacheDir: "/tmp/customer-care-e1e2-vite", optimizeDeps: { include: ["react", "react-dom", "react-dom/client", "sonner", "zod", "next/dynamic"] }, plugins: [react(), {
  name: "customer-care-e1e2-boundary",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url === "/" || req.url?.startsWith("/?")) {
        res.setHeader("Content-Type", "text/html");
        server.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/qa/customer-care-e1e2-fixture.tsx"></script></body></html>').then(html => res.end(html)); return;
      }
      next();
    });
  },
  resolveId(id) { if (id.startsWith(prefix)) return id; },
  load(id) {
    if (id === prefix + "navigation") return navigation;
    if (id === prefix + "link") return 'export default "a"; export const useLinkStatus=()=>({pending:false});';
    if (id === prefix + "actions") return [...actionNames].map(name => `export const ${name}=async()=>{globalThis.__qaActions=(globalThis.__qaActions||0)+1;return {success:false,error:'合成預覽停用業務操作'};};`).join("\n");
  },
}], resolve: { alias: [
  { find: "next/navigation", replacement: prefix + "navigation" },
  { find: "next/link", replacement: prefix + "link" },
  { find: /^@\/server\/actions\/.*$/, replacement: prefix + "actions" },
  { find: "@", replacement: path.join(root, "src") },
] }, css: { postcss: { plugins: [tailwind()] } }, server: { host: "127.0.0.1", port: 0 } });
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
let browser; const results = [], errors = [];
try {
  browser = await chromium.launch({ executablePath: process.env.QA_CHROME || undefined, headless: true, args: ["--no-sandbox"] });
  for (const [width, height] of [[1366, 900], [1920, 1080], [1024, 768], [768, 1024], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height } }), page = await context.newPage(); page.setDefaultTimeout(20000);
    page.on("pageerror", e => errors.push({ width, error: e.message })); page.on("console", m => { if (m.type() === "error") errors.push({ width, error: m.text() }); });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin + "/");
    const cancelled = page.getByRole("region", { name: "取消後未再預約" });
    await cancelled.waitFor();
    // E1: facts only (original slot and recorded source), never a guessed reason.
    await cancelled.getByText("體驗預約取消後未再預約，尚未到店", { exact: true }).waitFor();
    await cancelled.getByText("原預約 2026/11/18 10:00｜取消來源未記錄｜近 60 天取消 2 次", { exact: true }).waitFor();
    // Listed once: the long-name customer stays under 好久不見 with the other reasons on the row.
    assert.equal(await page.getByText(/名字很長的測試顧客/).count(), 1, "customer listed more than once");
    await page.getByRole("region", { name: "好久不見" }).getByText("另符合：取消後未再預約、額度快用完", { exact: true }).waitFor();
    // E2: latest sent notice with its count; sent ≠ read; stop by type.
    await page.getByText("自動通知：剩最後 1 堂通知・2026/12/01 18:00 已發送・顧客點選：之後再看看（30 天內共 2 則）", { exact: true }).waitFor();
    await cancelled.getByText("顧客已停收：體驗後關懷", { exact: true }).waitFor();
    assert.equal(await page.getByText(/已讀|已回覆|已完成關懷/).count(), 0);
    // A notice does not settle a reminder: pending count is per customer (3) and the handled one stays handled.
    await page.getByRole("tab", { name: /待關懷\s*3 位/ }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "page overflow");
    for (const button of await page.getByRole("button", { name: "關懷", exact: true }).all()) { const box = await button.boundingBox(); assert.ok(box.height >= 44, "touch target"); }
    await page.screenshot({ path: path.join(out, `care-${width}.png`), fullPage: true });
    // The care panel lists every reason and every notice.
    await page.getByRole("region", { name: "好久不見" }).getByRole("button", { name: "關懷", exact: true }).click();
    const dialog = page.getByRole("dialog"); await dialog.waitFor();
    await dialog.getByText("自動通知：方案到期提醒・2026/11/25 18:00 已發送", { exact: true }).waitFor();
    await dialog.getByText("取消後未再預約，目前沒有可用方案", { exact: true }).waitFor();
    await dialog.getByText("這筆紀錄同時套用：回店關懷、取消後關懷、額度關懷", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "dialog overflow");
    await page.screenshot({ path: path.join(out, `care-dialog-${width}.png`) });
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("tab", { name: /已處理／已安排/ }).click();
    await page.getByRole("region", { name: "額度快用完" }).getByText("合成顧客丁", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => globalThis.__qaActions || 0), 0, "no business action called");
    results.push({ width, height, e1: true, e2: true, once: true, dialog: true, overflow: false }); console.log(JSON.stringify(results.at(-1)));
    await context.close();
  }
  assert.equal(errors.length, 0, JSON.stringify(errors));
  writeFileSync(path.join(out, "results.json"), JSON.stringify({ synthetic: true, results, errors }, null, 2)); console.log(JSON.stringify({ out, cases: results.length, errors }));
} finally { await browser?.close(); await server.close(); }
