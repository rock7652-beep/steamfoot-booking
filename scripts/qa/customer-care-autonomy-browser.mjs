// #1729 AI 自主關懷（蒸足）：顧客經營頁首摘要、三個工作區與首頁摘要，合成資料於隔離 Vite 頁面驗證。
// No authentication, production routes, business writes or LINE. Run: QA_CHROME=/opt/pw-browsers/chromium node scripts/qa/customer-care-autonomy-browser.mjs
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/postcss";
import { createRequire } from "node:module";
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QA_PLAYWRIGHT_MODULE || "playwright");
const root = process.cwd(), out = path.resolve(process.env.QA_OUTPUT || "/tmp/customer-care-autonomy-browser");
mkdirSync(out, { recursive: true });
const prefix = "\0customer-care-autonomy:";
const actionNames = new Set();
for (const name of readdirSync(path.join(root, "src/server/actions"))) {
  if (!name.endsWith(".ts")) continue;
  for (const match of readFileSync(path.join(root, "src/server/actions", name), "utf8").matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(\w+)/g)) actionNames.add(match[1]);
}
const navigation = `const router={refresh(){globalThis.__qaRefresh=(globalThis.__qaRefresh||0)+1;},push(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const unstable_rethrow=()=>{};export const redirect=()=>{};`;
const server = await createServer({ root, configFile: false, define: { "process.env": "{}" }, cacheDir: "/tmp/customer-care-autonomy-vite", optimizeDeps: { include: ["react", "react-dom", "react-dom/client", "sonner", "zod", "next/dynamic"] }, plugins: [react(), {
  name: "customer-care-e6-boundary",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url === "/" || req.url?.startsWith("/?")) {
        res.setHeader("Content-Type", "text/html");
        server.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/qa/customer-care-autonomy-fixture.tsx"></script></body></html>').then(html => res.end(html)); return;
      }
      next();
    });
  },
  resolveId(id) { if (id.startsWith(prefix)) return id; },
  load(id) {
    if (id === prefix + "navigation") return navigation;
    if (id === prefix + "link") return 'export default "a"; export const useLinkStatus=()=>({pending:false});';
    // E6 send/consent return synthetic results so the result display can be checked; nothing is written or sent.
    if (id === prefix + "actions") return [...actionNames].map(name => name === "saveCareAutomationSwitch"
      ? `export const ${name}=async(input)=>{globalThis.__qaSwitch=(globalThis.__qaSwitch||[]).concat([input.on]);await new Promise(r=>setTimeout(r,globalThis.__qaDelay||0));return globalThis.__qaFail?{success:false,error:'合成：儲存失敗'}:{success:true,on:input.on};};`
      : name === "setMyCareConsentAction" ? `export const ${name}=async(input)=>{globalThis.__qaConsentCalls=(globalThis.__qaConsentCalls||0)+1;if(globalThis.__qaConsentFail)return {success:false,error:"儲存失敗，請稍後再試"};globalThis.__qaConsent=input.consent;return {success:true,consent:input.consent};};`
      : `export const ${name}=async()=>{globalThis.__qaActions=(globalThis.__qaActions||0)+1;return {success:false,error:'合成預覽停用業務操作'};};`).join("\n");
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
  for (const [label, width, height] of [["desktop-1366", 1366, 900], ["desktop-1920", 1920, 1080], ["ipad-landscape", 1180, 820], ["ipad-portrait", 820, 1180], ["phone", 390, 844], ["phone-small", 360, 740]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 }), page = await context.newPage(); page.setDefaultTimeout(20000);
    page.on("pageerror", e => errors.push({ width, error: e.message })); page.on("console", m => { if (m.type() === "error") errors.push({ width, error: m.text() }); });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin + "/");
    const care = page.getByRole("region", { name: "顧客經營" });
    const summary = care.getByRole("region", { name: "顧客關懷摘要" });
    for (const text of ["需要你處理", "AI 已關懷（近 14 天）", "關懷後回店（近 14 天）", "AI 自動關懷：開啟中"]) await summary.getByText(text, { exact: false }).first().waitFor();
    assert.equal(await care.getByRole("switch").count(), 0, "no second switch on the care page");
    const tabs = care.getByRole("tablist", { name: "顧客關懷工作區" });
    assert.match(await tabs.innerText(), /需要處理\s*1 位[\s\S]*AI 關懷\s*7 位[\s\S]*顧客名單\s*14 位/);
    // 需要處理：只有真正需要店長的人。
    assert.equal(await care.getByText("合成顧客甲").count(), 1);
    assert.equal(await care.getByText("合成體驗顧客1").count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "needs overflow");
    await page.screenshot({ path: path.join(out, `care-autonomy-${label}-needs.png`), fullPage: true });
    await tabs.getByRole("tab", { name: /AI 關懷/ }).click();
    for (const group of ["待發送", "顧客回覆", "已預約", "已回店", "已發送", "略過"]) await care.getByRole("region", { name: group }).waitFor();
    await care.getByText("AI 關懷：略過・2026/12/13・本店 LINE 綁定尚未確認或無法傳送（不自動重送）").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "ai overflow");
    await page.screenshot({ path: path.join(out, `care-autonomy-${label}-ai.png`), fullPage: true });
    await tabs.getByRole("tab", { name: /顧客名單/ }).click();
    for (const title of ["好久不見", "歷史體驗未購買方案"]) await care.getByRole("region", { name: title }).waitFor();
    await care.getByText("顧客名單供篩選與人工聯絡，不是每天的待辦", { exact: false }).waitFor();
    // 已祝福但仍有回店關懷待處理的顧客：列在好久不見，保留關懷動作（Codex #1782）。
    assert.equal(await care.getByRole("region", { name: "本月生日" }).count(), 0);
    await care.getByRole("region", { name: "好久不見" }).getByText("合成顧客生日").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "list overflow");
    await page.screenshot({ path: path.join(out, `care-autonomy-${label}-list.png`), fullPage: true });
    results.push({ label, width, height, summary: true, threeAreas: true, noSecondSwitch: true, overflow: false }); console.log(JSON.stringify(results.at(-1)));
    await context.close();
  }
  assert.deepEqual(errors, []);
  writeFileSync(path.join(out, "results.json"), JSON.stringify({ synthetic: true, results, errors }, null, 2)); console.log(JSON.stringify({ out, cases: results.length, errors }));
} finally { await browser?.close(); await server.close(); }
