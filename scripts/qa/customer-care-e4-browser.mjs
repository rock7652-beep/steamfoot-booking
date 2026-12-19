// 好久不見 with E4 (no-plan regulars by personal visit cycle) on synthetic data in an isolated Vite page.
// No authentication, production routes, business writes or LINE. Run: QA_CHROME=/opt/pw-browsers/chromium node scripts/qa/customer-care-e4-browser.mjs
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/postcss";
import { createRequire } from "node:module";
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QA_PLAYWRIGHT_MODULE || "playwright");
const root = process.cwd(), out = path.resolve(process.env.QA_OUTPUT || "/tmp/customer-care-e4-browser");
mkdirSync(out, { recursive: true });
const prefix = "\0customer-care-e4:";
const actionNames = new Set();
for (const name of readdirSync(path.join(root, "src/server/actions"))) {
  if (!name.endsWith(".ts")) continue;
  for (const match of readFileSync(path.join(root, "src/server/actions", name), "utf8").matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(\w+)/g)) actionNames.add(match[1]);
}
const navigation = `const router={refresh(){},push(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const unstable_rethrow=()=>{};export const redirect=()=>{};`;
const server = await createServer({ root, configFile: false, define: { "process.env": "{}" }, cacheDir: "/tmp/customer-care-e4-vite", optimizeDeps: { include: ["react", "react-dom", "react-dom/client", "sonner", "zod", "next/dynamic"] }, plugins: [react(), {
  name: "customer-care-e4-boundary",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url === "/" || req.url?.startsWith("/?")) {
        res.setHeader("Content-Type", "text/html");
        server.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/qa/customer-care-e4-fixture.tsx"></script></body></html>').then(html => res.end(html)); return;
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
    const inactive = page.getByRole("region", { name: "好久不見" });
    await inactive.waitFor();
    // Plain reasons: days since the last visit, plan state, usual cycle (or irregular); never「流失」.
    await inactive.getByText("已 20 天未到店,套票已用完未續", { exact: true }).waitFor();
    await inactive.getByText("平常約 7 天來一次｜最後到店 2026/11/20", { exact: true }).waitFor();
    await inactive.getByText("已 25 天未到店,方案已到期未續", { exact: true }).waitFor();
    await inactive.getByText("到店間隔不固定｜最後到店 2026/11/05", { exact: true }).waitFor();
    await inactive.getByText("已 41 天未到店,仍有 3 堂", { exact: true }).waitFor();
    assert.equal(await page.getByText(/流失/).count(), 0, "no churn label");
    // E2 notice shown; a future booking moves the customer to handled.
    await inactive.getByText(/方案到期提醒・2026\/11\/25 18:00 已發送/).waitFor();
    await page.getByRole("tab", { name: /待關懷\s*4 位/ }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "page overflow");
    for (const button of await page.getByRole("button", { name: "關懷", exact: true }).all()) { const box = await button.boundingBox(); assert.ok(box.height >= 44, "touch target"); }
    await page.screenshot({ path: path.join(out, `care-e4-${width}.png`), fullPage: true });
    await page.getByRole("tab", { name: /已處理／已安排/ }).click();
    await page.getByRole("region", { name: "好久不見" }).getByText("合成顧客戊", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => globalThis.__qaActions || 0), 0, "no business action called");
    results.push({ width, height, e4Reasons: true, handled: true, overflow: false }); console.log(JSON.stringify(results.at(-1)));
    await context.close();
  }
  assert.equal(errors.length, 0, JSON.stringify(errors));
  writeFileSync(path.join(out, "results.json"), JSON.stringify({ synthetic: true, results, errors }, null, 2)); console.log(JSON.stringify({ out, cases: results.length, errors }));
} finally { await browser?.close(); await server.close(); }
