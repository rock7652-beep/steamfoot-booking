// Run from the repo root: node scripts/qa/plan-reminder-manager-browser.mjs
// Synthetic Reminder Management QA. All backend imports and network requests are blocked;
// screenshots and results are local evidence for layout/interaction, not production business acceptance.
import { build } from "esbuild";
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = process.cwd(), output = process.env.QA_OUTPUT || "/tmp/plan-reminder-manager-qa";
mkdirSync(output, { recursive: true });
await build({
  entryPoints: ["scripts/qa/plan-reminder-manager-fixture.tsx"], bundle: true, format: "iife", jsx: "automatic",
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

const SIZES = [["desktop-1366", 1366, 900], ["wide-1920", 1920, 1080], ["ipad-landscape", 1024, 768], ["ipad-portrait", 768, 1024], ["phone-390", 390, 844], ["phone-360", 360, 740]];
const results = [], failures = [];
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("pageerror", e => failures.push(e.message));
  await page.route("**/*", route => route.request().url().startsWith("http://synthetic.invalid/")
    ? route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body class="bg-earth-50"><div id="root"></div></body></html>' })
    : (failures.push("Unexpected network: " + route.request().url()), route.abort()));
  async function load(query, [w, h]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("http://synthetic.invalid/reminders?" + query);
    await page.addStyleTag({ path: path.join(output, "fixture.css") });
    await page.addScriptTag({ path: path.join(output, "fixture.js") });
    await page.getByText("方案餘額與到期設定").waitFor();
  }
  const dialog = () => page.getByRole("dialog");
  async function openManager() { await page.getByRole("button", { name: /管理方案/ }).click(); await dialog().waitFor(); }
  async function geometry() {
    return page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]').getBoundingClientRect();
      const footer = document.querySelector('[role="dialog"] footer').getBoundingClientRect();
      const save = [...document.querySelectorAll('[role="dialog"] footer button')].at(-1).getBoundingClientRect();
      const prev = document.querySelector('[aria-label="通知預覽"]');
      const settings = prev?.previousElementSibling;
      return { pageOverflow: document.documentElement.scrollWidth > innerWidth + 1, dialogOverflow: document.querySelector('[role="dialog"]').scrollWidth > d.width + 1,
        fits: d.left >= -1 && d.right <= innerWidth + 1 && d.top >= -1, footerVisible: footer.bottom <= innerHeight + 1 && save.bottom <= innerHeight + 1,
        sideBySide: !!prev && getComputedStyle(prev).display !== "none" && !!settings && getComputedStyle(settings).display !== "none" && prev.getBoundingClientRect().left > settings.getBoundingClientRect().left + 100 };
    });
  }

  // 1) Layout at every size, three modules, 77 plans (mixed units for sports).
  for (const mod of ["course", "music", "beauty"]) for (const [name, w, h] of SIZES) {
    await load(`module=${mod}&size=77${mod === "course" ? "&mixed=1" : ""}`, [w, h]);
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw Error(`page overflow ${mod}/${name}`);
    await openManager();
    const g = await geometry();
    if (g.pageOverflow || g.dialogOverflow || !g.fits) throw Error(`dialog geometry ${mod}/${name} ${JSON.stringify(g)}`);
    if (!g.footerVisible) throw Error(`save bar not reachable ${mod}/${name}`);
    if (w >= 1024 && !g.sideBySide) throw Error(`expected settings+preview side by side ${mod}/${name}`);
    if (w < 1024) {
      if (g.sideBySide) throw Error(`expected settings/preview switch ${mod}/${name}`);
      await page.getByRole("tab", { name: "通知預覽" }).click();
      await page.getByText("示意資料，預覽不會發送通知").waitFor();
      await page.getByRole("tab", { name: "設定" }).click();
    }
    await page.screenshot({ path: path.join(output, `${mod}-${name}.png`) });
    results.push({ module: mod, size: name, plans: 77, ...g });
  }

  // 2) Batch 1500 mixed plans; fine-tune; save summary; success keeps place; resize keeps drafts.
  await load("module=course&size=1500&mixed=1", [1366, 900]);
  await openManager();
  await page.getByLabel("搜尋提醒方案").fill("方案 00");
  await page.getByRole("button", { name: "批次設定" }).click();
  await page.getByRole("radiogroup", { name: "批次範圍" }).getByText(/^篩選結果/).click();
  const filteredCount = Number((await page.getByRole("radiogroup", { name: "批次範圍" }).getByText(/^篩選結果/).textContent()).match(/\d+/)[0]);
  await page.getByLabel("剩餘提醒批次動作").selectOption("custom");
  await page.getByLabel("批次堂數門檻").fill("2");
  await page.getByLabel("批次點數門檻").fill("25");
  await page.getByLabel("到期提醒批次動作").selectOption("skip");
  let t = Date.now();
  await page.getByRole("button", { name: /^套用到 \d+ 個方案$/ }).click();
  await page.getByText(`已套用到 ${filteredCount} 個方案`).waitFor();
  const batchMs = Date.now() - t;
  await page.getByRole("button", { name: "修改", exact: true }).first().click();
  const firstName = (await page.locator('[role="dialog"] li p.font-medium').first().textContent()).trim();
  await page.getByLabel(`${firstName} 提醒門檻`).fill("9");
  await page.setViewportSize({ width: 768, height: 1024 });
  if (await page.getByLabel(`${firstName} 提醒門檻`).inputValue() !== "9") throw Error("draft lost on resize");
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.locator('[role="dialog"] [aria-label="通知預覽"]').getByText(firstName).first().waitFor();
  await page.getByRole("button", { name: "儲存全部修改" }).click();
  const summary = await page.getByRole("region", { name: "儲存前確認" }).textContent();
  const affected = Number(summary.match(/影響 (\d+) 個方案/)?.[1]);
  // Plans that already had the same rule are not counted; the rest of the filter (beyond the 60 rendered rows) is.
  if (!(affected > 60 && affected <= filteredCount) || !summary.includes("不會立即發送通知")) throw Error("summary: " + summary);
  await page.screenshot({ path: path.join(output, "batch-summary-1366.png") });
  t = Date.now();
  await page.getByRole("button", { name: "確認儲存" }).click();
  await page.getByText(/已儲存 ✓/).waitFor();
  const saveMs = Date.now() - t;
  if (!(await dialog().isVisible())) throw Error("dialog closed after save");
  if (await page.getByLabel("搜尋提醒方案").inputValue() !== "方案 00") throw Error("search reset after save");
  if (await page.getByLabel(`${firstName} 提醒門檻`).inputValue() !== "9") throw Error("editor collapsed after save");
  const writes = await page.evaluate(() => window.reminderSaves);
  const last = writes.at(-1);
  if (Object.keys(last.plans).length !== affected) throw Error("batch beyond rendered rows not sent");
  if (Object.values(last.plans).some(p => p.expiry)) throw Error("batch touched expiry");
  results.push({ scenario: "batch-1500-filtered", filteredCount, affected, batchMs, saveMs, keptSearch: true, keptEditor: true });

  // 3) Failure keeps drafts; closing keeps drafts; reopen restores scroll; leaving warns only when dirty.
  await page.getByLabel(`${firstName} 提醒門檻`).fill("11");
  await page.evaluate(() => { window.reminderSaveFail = true; });
  await page.getByRole("button", { name: "儲存全部修改" }).click();
  await page.getByRole("button", { name: "確認儲存" }).click();
  await page.getByText("模擬儲存失敗（修改已保留）").waitFor();
  if (await page.getByLabel(`${firstName} 提醒門檻`).inputValue() !== "11") throw Error("draft lost after failure");
  await page.evaluate(() => { window.reminderSaveFail = false; });
  await page.getByRole("button", { name: "關閉管理方案提醒" }).click();
  await dialog().waitFor({ state: "detached" });
  await page.getByText("未儲存", { exact: true }).first().waitFor();
  let prompted = false;
  page.once("dialog", d => { prompted = true; d.dismiss(); });
  await page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); window.__blocked = e.defaultPrevented; });
  if (!(await page.evaluate(() => window.__blocked))) throw Error("unsaved leave not guarded");
  await openManager();
  if (await page.getByLabel(`${firstName} 提醒門檻`).inputValue() !== "11") throw Error("draft lost after close/reopen");
  await page.getByRole("button", { name: "取消全部修改" }).click();
  if (await page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })) throw Error("clean state still guards leave");
  results.push({ scenario: "failure-close-leave", draftKeptOnFailure: true, draftKeptOnClose: true, leaveGuardOnlyWhenDirty: true, prompted });

  // 4) Store default + exception + restore; single plan; beauty revision; phone flow; read-only.
  await load("module=beauty&size=1", [390, 844]);
  await openManager();
  await page.getByRole("switch", { name: "全店預設剩餘提醒" }).check();
  await page.getByLabel("全店預設次數門檻").fill("2");
  await page.getByText("剩 2 次／用完提醒").first().waitFor();
  await page.getByRole("button", { name: "儲存全部修改" }).scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "儲存全部修改" }).click();
  await page.getByRole("button", { name: "確認儲存" }).click();
  await page.getByText(/已儲存 ✓/).waitFor();
  await page.getByRole("button", { name: "修改", exact: true }).click();
  await page.getByRole("radiogroup", { name: /剩餘提醒來源/ }).getByText("個別設定").click();
  await page.getByLabel(/提醒門檻$/).fill("4");
  await page.getByRole("button", { name: "儲存全部修改" }).click();
  await page.getByRole("button", { name: "確認儲存" }).click();
  await page.getByText(/已儲存 ✓/).waitFor();
  await page.getByRole("button", { name: "恢復沿用預設" }).click();
  await page.getByRole("tab", { name: "通知預覽" }).click();
  await page.screenshot({ path: path.join(output, "beauty-single-phone-preview.png") });
  await page.getByRole("tab", { name: "設定" }).click();
  await page.getByRole("button", { name: "儲存全部修改" }).click();
  await page.getByRole("button", { name: "確認儲存" }).click();
  await page.getByText(/已儲存 ✓/).waitFor();
  const bw = await page.evaluate(() => window.reminderSaves);
  // The default save already rewrote plan0 (revision 0→1); each later save must send the latest revision.
  if (bw[1].revisions.plan0 !== 1 || bw[2].revisions.plan0 !== 2) throw Error("beauty revisions did not advance " + JSON.stringify(bw.map(w => w.revisions)));
  if (bw[2].plans.plan0.balance.mode !== "default") throw Error("restore default not sent");
  results.push({ scenario: "beauty-single-default-exception-restore-phone", revisions: bw.map(w => w.revisions?.plan0 ?? null) });

  await load("module=music&size=77&readOnly=1", [1024, 768]);
  await openManager();
  await page.getByLabel("搜尋提醒方案").fill("0001");
  if (!(await page.getByRole("switch", { name: "全店預設剩餘提醒" }).isDisabled())) throw Error("read-only can edit");
  if (!(await page.getByRole("button", { name: "儲存全部修改" }).isDisabled())) throw Error("read-only can save");
  results.push({ scenario: "read-only-music-ipad", searchable: true, editable: false });

  await load("module=course&size=77&master=off", [1366, 900]);
  await openManager();
  await page.getByText("全店到期提醒：關閉中").waitFor();
  await page.screenshot({ path: path.join(output, "course-master-off-1366.png") });
  results.push({ scenario: "master-switch-off-shown" });

  // 5) iPhone: confirm / saving / failed states. Fields must be ≥16px (else iOS Safari zooms in and keeps the zoom,
  // cutting off the right-side switches and the save bar); nothing may overflow the dialog or the viewport.
  async function phoneState(label) {
    const g = await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]'), r = d.getBoundingClientRect();
      const small = [...d.querySelectorAll('input:not([type=checkbox]):not([type=radio]),select,textarea')].map(e => [e.getAttribute("aria-label"), parseFloat(getComputedStyle(e).fontSize)]).filter(([, f]) => f < 16);
      const outside = [...d.querySelectorAll('[role="switch"], footer button')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect()).filter(b => b.left < -1 || b.right > innerWidth + 1).length;
      const footer = d.querySelector("footer").getBoundingClientRect();
      return { small, outside, pageOverflow: document.documentElement.scrollWidth > innerWidth + 1, dialogOverflow: d.scrollWidth > r.width + 1, footerVisible: footer.bottom <= innerHeight + 1 && footer.top < innerHeight };
    });
    if (g.small.length || g.outside || g.pageOverflow || g.dialogOverflow || !g.footerVisible) throw Error(`phone ${label} ${JSON.stringify(g)}`);
    await page.screenshot({ path: path.join(output, `phone-${label}.png`) });
    return g;
  }
  for (const [name, w, h] of [["phone-390", 390, 844], ["phone-375", 375, 667], ["phone-320", 320, 568]]) {
    await load("module=course&size=77", [w, h]);
    await openManager();
    await page.getByRole("switch", { name: "全店預設剩餘提醒" }).check();
    await page.getByLabel(/^全店預設.+數門檻$/).fill("1");
    await page.getByRole("button", { name: "儲存全部修改" }).click();
    await phoneState(`${name}-confirm`);
    await page.evaluate(() => { window.reminderSaveFail = true; window.reminderSaveDelay = 1500; });
    await page.getByRole("button", { name: "確認儲存" }).click();
    await page.getByRole("status").filter({ hasText: "儲存中…" }).waitFor();
    await phoneState(`${name}-saving`);
    await page.getByText("模擬儲存失敗（修改已保留）").waitFor();
    await phoneState(`${name}-failed`);
    await page.evaluate(() => { window.reminderSaveFail = false; window.reminderSaveDelay = 150; });
    if (await page.getByRole("button", { name: "返回修改" }).isVisible()) await page.getByRole("button", { name: "返回修改" }).click();
    await page.getByRole("button", { name: "取消全部修改" }).click(); // clean, so the next load is not held by the leave guard
    results.push({ scenario: `phone-save-states-${name}`, states: ["confirm", "saving", "failed"], fieldsAtLeast16px: true, noOverflow: true });
  }
  if (failures.length) throw Error(failures.join("\n"));
} finally { await browser.close(); }
writeFileSync(path.join(output, "results.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.filter(r => r.scenario), null, 1));
console.log(`OK ${results.length} checks → ${output}`);
