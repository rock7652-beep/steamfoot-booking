// E6 回店關懷 (settings rows, confirm-send rows, member consent) on synthetic data in an isolated Vite page.
// No authentication, production routes, business writes or LINE. Run: QA_CHROME=/opt/pw-browsers/chromium node scripts/qa/customer-care-e6-browser.mjs
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/postcss";
import { createRequire } from "node:module";
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QA_PLAYWRIGHT_MODULE || "playwright");
const root = process.cwd(), out = path.resolve(process.env.QA_OUTPUT || "/tmp/customer-care-e6-browser");
mkdirSync(out, { recursive: true });
const prefix = "\0customer-care-e6:";
const actionNames = new Set();
for (const name of readdirSync(path.join(root, "src/server/actions"))) {
  if (!name.endsWith(".ts")) continue;
  for (const match of readFileSync(path.join(root, "src/server/actions", name), "utf8").matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(\w+)/g)) actionNames.add(match[1]);
}
const navigation = `const router={refresh(){},push(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const unstable_rethrow=()=>{};export const redirect=()=>{};`;
const server = await createServer({ root, configFile: false, define: { "process.env": "{}" }, cacheDir: "/tmp/customer-care-e6-vite", optimizeDeps: { include: ["react", "react-dom", "react-dom/client", "sonner", "zod", "next/dynamic"] }, plugins: [react(), {
  name: "customer-care-e6-boundary",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url === "/" || req.url?.startsWith("/?")) {
        res.setHeader("Content-Type", "text/html");
        server.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/qa/customer-care-e6-fixture.tsx"></script></body></html>').then(html => res.end(html)); return;
      }
      next();
    });
  },
  resolveId(id) { if (id.startsWith(prefix)) return id; },
  load(id) {
    if (id === prefix + "navigation") return navigation;
    if (id === prefix + "link") return 'export default "a"; export const useLinkStatus=()=>({pending:false});';
    // E6 send/consent return synthetic results so the result display can be checked; nothing is written or sent.
    if (id === prefix + "actions") return [...actionNames].map(name => name === "sendCareAutomationAction"
      ? `export const ${name}=async(input)=>{globalThis.__qaSends=(globalThis.__qaSends||[]).concat([input.targets.map(t=>t.customerId)]);return {success:true,data:{outcomes:input.targets.map((t,i)=>({customerId:t.customerId,kind:t.kind,status:i===1?'SKIPPED':'SENT',reason:i===1?'顧客已有預約':null}))}};};`
      : name === "setMyCareConsentAction" ? `export const ${name}=async(input)=>{globalThis.__qaConsent=input.consent;return {success:true,consent:input.consent};};`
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
  for (const [width, height] of [[1366, 900], [1920, 1080], [1024, 768], [768, 1024], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height } }), page = await context.newPage(); page.setDefaultTimeout(20000);
    page.on("pageerror", e => errors.push({ width, error: e.message })); page.on("console", m => { if (m.type() === "error") errors.push({ width, error: m.text() }); });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin + "/");
    // 提醒管理：兩種類型、預設模式、自動關懷未開放。
    const settings = page.getByRole("region", { name: "提醒管理 回店關懷" });
    await settings.locator("summary", { hasText: "取消後關懷" }).getByText("關閉", { exact: true }).waitFor();
    await settings.locator("summary", { hasText: "套票用完或到期" }).getByText("人工確認", { exact: true }).waitFor();
    await settings.locator("summary", { hasText: "套票用完或到期" }).click();
    await settings.getByText("已確認送出 12 則・停收 1 人（8%）").waitFor();
    const radios = settings.getByRole("radiogroup", { name: "回店關懷模式" });
    assert.equal(await radios.getByRole("radio", { name: /自動關懷/ }).isDisabled(), true, "auto mode locked");
    assert.equal(await radios.getByRole("radio", { name: "人工確認" }).isChecked(), true, "saved mode shown");
    // 顧客經營：待確認、暫不可送原因、整區送出只含可送者。
    const inactive = page.getByRole("region", { name: "好久不見" });
    await inactive.getByText("回店關懷待確認・暫不可送：顧客尚未同意接收關懷訊息").waitFor();
    assert.equal(await inactive.getByRole("button", { name: "確認關懷" }).count(), 3);
    await page.screenshot({ path: path.join(out, `care-e6-${width}.png`), fullPage: true });
    await inactive.getByRole("button", { name: "確認關懷" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText(/合成顧客甲 您好，這裡是合成門市/).waitFor();
    await page.screenshot({ path: path.join(out, `care-e6-modal-${width}.png`) });
    await dialog.getByRole("button", { name: "送出" }).click();
    await inactive.getByText("回店關懷：已送出關懷訊息").waitFor();
    page.once("dialog", d => d.accept());
    await inactive.getByRole("button", { name: "全部送出（1）" }).click();
    await inactive.getByText("回店關懷：已送出關懷訊息").nth(1).waitFor();
    const sends = await page.evaluate(() => globalThis.__qaSends);
    assert.deepEqual(sends, [["a"], ["b"]], "only eligible customers sent, each once");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "page overflow");
    for (const button of await page.getByRole("button", { name: /確認關懷|全部送出|關懷/ }).all()) { if (!await button.isVisible()) continue; const box = await button.boundingBox(); assert.ok(box.height >= 44, "touch target"); }
    // 會員專區同意卡（預設不接收）。
    await page.goto(origin + "/?view=member");
    await page.getByText("目前：不接收").waitFor();
    await page.getByRole("button", { name: "同意接收" }).click();
    await page.getByText("目前：同意接收").waitFor();
    assert.equal(await page.evaluate(() => globalThis.__qaConsent), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "member overflow");
    await page.screenshot({ path: path.join(out, `care-e6-member-${width}.png`), fullPage: true });
    assert.equal(await page.evaluate(() => globalThis.__qaActions || 0), 0, "no other business action called");
    results.push({ width, height, settings: true, confirmSend: true, batchOnlyEligible: true, consent: true, overflow: false }); console.log(JSON.stringify(results.at(-1)));
    await context.close();
  }
  assert.equal(errors.length, 0, JSON.stringify(errors));
  writeFileSync(path.join(out, "results.json"), JSON.stringify({ synthetic: true, results, errors }, null, 2)); console.log(JSON.stringify({ out, cases: results.length, errors }));
} finally { await browser?.close(); await server.close(); }
