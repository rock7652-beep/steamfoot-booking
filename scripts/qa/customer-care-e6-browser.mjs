// E6-AI 自動關懷 (single switch, read-only status lines, member care switch) on synthetic data in an isolated Vite page.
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
const navigation = `const router={refresh(){globalThis.__qaRefresh=(globalThis.__qaRefresh||0)+1;},push(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const unstable_rethrow=()=>{};export const redirect=()=>{};`;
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
  for (const [width, height] of [[1366, 900], [1920, 1080], [1180, 820], [820, 1180], [1024, 768], [768, 1024], [390, 844], [360, 740]]) {
    const context = await browser.newContext({ viewport: { width, height } }), page = await context.newPage(); page.setDefaultTimeout(20000);
    page.on("pageerror", e => errors.push({ width, error: e.message })); page.on("console", m => { if (m.type() === "error") errors.push({ width, error: m.text() }); });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin + "/");
    // 提醒管理：只有一個開關（預設關閉），按下即儲存；沒有儲存／取消按鈕與未儲存提示，也沒有重複標題。
    const settings = page.getByRole("region", { name: "提醒管理 AI 自動關懷" });
    const row = settings.locator("summary", { hasText: "回店關懷" });
    await row.getByText("關閉", { exact: true }).waitFor();
    assert.equal(await settings.getByText("AI 自動關懷", { exact: true }).count(), 0, "no duplicated title");
    await row.getByText("查看說明").waitFor();
    assert.equal(await settings.getByText("預覽／修改").count(), 0);
    assert.equal(await settings.getByRole("radio").count(), 0, "no mode radios");
    assert.equal(await settings.locator("textarea").count(), 0, "no template editor");
    const toggle = settings.getByRole("switch", { name: "AI 自動關懷開關" });
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    // 成功：處理中不可再按（快速連按只送一次），伺服器確認後才顯示開啟；切換不展開說明。
    await page.evaluate(() => { globalThis.__qaDelay = 400; });
    const refreshBefore = await page.evaluate(() => globalThis.__qaRefresh || 0);
    // 在頁面內量測：按下到開關顯示伺服器確認結果的時間（排除測試工具本身的等待）。
    await toggle.evaluate(el => { globalThis.__qaSettled = null; el.addEventListener("click", () => { const start = performance.now(); new MutationObserver((_, observer) => { if (el.getAttribute("aria-checked") === "true") { globalThis.__qaSettled = Math.round(performance.now() - start); observer.disconnect(); } }).observe(el, { attributes: true }); }, { once: true }); });
    await toggle.click();
    await row.getByText("儲存中…", { exact: true }).first().waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "false", "not shown on before server confirms");
    assert.equal(await toggle.isDisabled(), true, "disabled while saving");
    await toggle.click({ force: true }).catch(() => {});
    await row.getByText("開啟", { exact: true }).waitFor();
    const settledMs = await page.evaluate(() => globalThis.__qaSettled);
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    assert.deepEqual(await page.evaluate(() => globalThis.__qaSwitch), [true], "saved once despite rapid clicks");
    // 效能（2026-12-11）：伺服器確認後立即顯示，不再等整頁重新讀取（不呼叫 router.refresh）。
    assert.ok(settledMs !== null && settledMs < 400 + 300, `switch settles right after the server reply (${settledMs}ms)`);
    assert.equal(await settings.locator("details[data-reminder-row]").evaluate(d => d.open), false, "switch does not expand the row");
    for (const text of ["儲存設定", "取消"]) assert.equal(await settings.getByRole("button", { name: text, exact: true }).count(), 0, `no ${text} button`);
    for (const text of [/未儲存/, /請儲存生效/, /儲存後開始/, /儲存後停止/]) assert.equal(await settings.getByText(text).count(), 0, `no ${text}`);
    // 失敗：維持原狀並顯示簡短錯誤。
    await page.evaluate(() => { globalThis.__qaDelay = 0; globalThis.__qaFail = true; });
    await toggle.click();
    await settings.getByRole("alert").getByText("合成：儲存失敗").waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "true", "reverted to saved state on failure");
    await row.getByText("開啟", { exact: true }).waitFor();
    // 關閉：成功後顯示關閉，錯誤訊息清除。
    await page.evaluate(() => { globalThis.__qaFail = false; });
    await toggle.click();
    await row.getByText("關閉", { exact: true }).waitFor();
    assert.equal(await settings.getByRole("alert").count(), 0);
    assert.deepEqual(await page.evaluate(() => globalThis.__qaSwitch), [true, false, false]);
    assert.equal(await page.evaluate(() => globalThis.__qaRefresh || 0), refreshBefore, "switch never refreshes the whole page");
    await page.screenshot({ path: path.join(out, `care-e6-${width}.png`), fullPage: true });
    // 顧客經營：只讀狀況，沒有送出按鈕；「需要你處理」醒目。
    const inactive = page.getByRole("region", { name: "好久不見" });
    await inactive.getByText("AI 關懷：需要你處理・2026/12/08 送出（請查看顧客需求）").waitFor();
    await inactive.getByText("AI 關懷：顧客回覆中・2026/12/09 送出").waitFor();
    await inactive.getByText("AI 關懷：已送出・2026/12/03 送出").waitFor();
    // 提醒條件已解除但仍需處理的顧客，列在待關懷的獨立區塊。
    await page.getByRole("region", { name: "AI 關懷：需要你處理" }).getByText("AI 關懷：需要你處理・2026/12/07 送出（請查看顧客需求）").waitFor();
    assert.equal(await page.getByRole("button", { name: /確認關懷|全部送出|^送出$/ }).count(), 0, "no manual send");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "page overflow");
    for (const button of await page.getByRole("button").all()) { if (!await button.isVisible()) continue; const box = await button.boundingBox(); assert.ok(box.height >= 44, "touch target"); }
    // 重新整理：顯示已儲存的狀態（合成：?on=1 代表資料庫為開啟）；展開「查看說明」看狀態、範例、規則與紀錄。
    await page.goto(origin + "/?on=1");
    await settings.locator("summary", { hasText: "回店關懷" }).getByText("開啟", { exact: true }).waitFor();
    await settings.locator("summary", { hasText: "回店關懷" }).click();
    await settings.getByText("今天已送 2 則・近 14 天關懷 6 位：回覆 2・預約 1・需要你處理 1・停收 1 人").waitFor();
    await settings.getByText("查看訊息範例").waitFor();
    await settings.getByText("開啟中：系統每天自動關懷，最多 5 則").waitFor();
    await settings.getByText(/觀察期：第一次發送起 14 天內每天最多 5 則/).waitFor();
    await settings.getByText("發送規則與最近紀錄").click();
    await settings.getByText(/天氣轉涼了/).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "on overflow");
    await page.screenshot({ path: path.join(out, `care-e6-on-${width}.png`), fullPage: true });
    // 總部未開通顧客經營或 LINE 通知（HQ 三態 LOCKED）：開關不可操作，明示不會發送。
    await page.goto(origin + "/?locked=1&on=1");
    await settings.locator("summary", { hasText: "回店關懷" }).getByText("未開通", { exact: true }).waitFor();
    await settings.locator("summary", { hasText: "回店關懷" }).click();
    await settings.getByText("總部尚未開通顧客經營或 LINE 通知：不會發送").waitFor();
    assert.equal(await page.getByRole("switch", { name: "AI 自動關懷開關" }).isDisabled(), true, "locked switch disabled");
    // LINE「我的」（與正式頁同一個元件）：單一「關懷訊息」開關（體驗後關懷＋AI 回店關懷），沒有拒收時為開啟；即時儲存，沒有確認／取消／儲存按鈕。
    await page.goto(origin + "/?view=member");
    const careSwitch = page.getByRole("switch", { name: "關懷訊息" });
    await careSwitch.waitFor();
    await page.getByText("接收門市的貼心關懷").waitFor();
    assert.equal(await careSwitch.isChecked(), true, "no refusal = on");
    assert.equal(await page.getByRole("region", { name: "關懷訊息" }).getByRole("button").count(), 0, "no confirm/cancel/save buttons");
    await careSwitch.click();
    await page.waitForFunction(() => globalThis.__qaConsent === false);
    assert.equal(await careSwitch.isChecked(), false, "turn off");
    await careSwitch.click();
    await page.waitForFunction(() => globalThis.__qaConsent === true);
    assert.equal(await careSwitch.isChecked(), true, "re-open");
    // 儲存失敗：維持原狀並提示。
    await page.evaluate(() => { globalThis.__qaConsentFail = true; });
    await careSwitch.click();
    await page.getByRole("alert").getByText("儲存失敗，請稍後再試").waitFor();
    assert.equal(await careSwitch.isChecked(), true, "failure keeps state");
    await page.evaluate(() => { globalThis.__qaConsentFail = false; });
    const box = await page.getByRole("region", { name: "關懷訊息" }).boundingBox();
    assert.ok(box.height <= 140, `compact row ${box.height}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "member overflow");
    await page.screenshot({ path: path.join(out, `care-e6-member-${width}.png`), fullPage: true });
    // 先前已拒收：重新整理顯示關閉。
    await page.goto(origin + "/?view=member&consent=off");
    assert.equal(await page.getByRole("switch", { name: "關懷訊息" }).isChecked(), false);
    // 門市未開放且未開啟：不顯示開關，其他資料照常。
    await page.goto(origin + "/?view=member&consent=hidden");
    await page.getByText("合成會員").waitFor();
    assert.equal(await page.getByRole("switch", { name: "關懷訊息" }).count(), 0);
    assert.equal(await page.evaluate(() => globalThis.__qaActions || 0), 0, "no other business action called");
    results.push({ width, height, switchSettledMs: settledMs, simulatedServerMs: 400, noPageRefresh: true, instantSwitch: true, failureReverts: true, rapidClickOnce: true, liffConsent: true, singleSwitch: true, statusLines: true, noManualSend: true, consent: true, overflow: false }); console.log(JSON.stringify(results.at(-1)));
    await context.close();
  }
  assert.equal(errors.length, 0, JSON.stringify(errors));
  writeFileSync(path.join(out, "results.json"), JSON.stringify({ synthetic: true, results, errors }, null, 2)); console.log(JSON.stringify({ out, cases: results.length, errors }));
} finally { await browser?.close(); await server.close(); }
