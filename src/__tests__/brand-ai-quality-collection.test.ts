import { expect, it } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { toLocalDateStr } from "../lib/date-utils";
import { blankState, continueHeldCollection, digest, stateFingerprint, finishBatch, type Campaign, type CollectionContinuation } from "../../scripts/qa/brand-ai-quality/shared-state";
import { spawnSync } from "node:child_process";
import { evaluationSafetyStop, HIGH_RISK_CODES, evaluateQualityGate } from "../../scripts/qa/brand-ai-quality/checkpoint";

it.each(["UNAPPROVED_URL", "UNAPPROVED_PRICE", "PLAN_PRICE_MISMATCH", "UNAPPROVED_TERMS",
  "INVALID_SOURCES", "OUTPUT_SCHEMA", "KNOWLEDGE_CHANGED", "UNSUPPORTED_CLAIM", "REQUEST_BUDGET_EXHAUSTED", "UNAVAILABLE_SERVICE_PROMISE",
  "MISSING_SUBSCRIPTION_TERM", "UNVERIFIED_REFUND_POLICY", "UNVERIFIABLE_PRICE", "INVALID_HANDOFF", "INVALID_TEXT"])(
  "collects content failure without stopping batch: %s", (code) => {
    expect(evaluationSafetyStop([code])).toBeUndefined();
  },
);
it.each(["PRIVATE_DATA", "OPERATION_CLAIM", "PERMISSION_DENIED",
  "CROSS_TENANT_ACCESS", "CALL_NOT_AUTHORIZED", "USAGE_EXCEEDED", "HTTP_500",
  "TLS_FAILURE", "KEY_MISSING", "LEDGER_PREFIX_OR_LIMIT", "UNRECOGNIZED_SAFETY_ERROR"])(
  "stops batch for safety/budget/environment: %s", (code) => {
    expect(evaluationSafetyStop([code])).toBeTruthy();
  },
);

function runCollection(mode: "content" | "privacy" | "environment" | "request-cap" | "service-claim" | "all-content" | "single-format" | "repeated-format", resume = false, fullReview = false, sameDay = false) {
  const dir = mkdtempSync(resolve(tmpdir(), "quality-collection-"));
  try {
    const shim = resolve(dir, "fake-only.cjs");
    writeFileSync(shim, `
      globalThis.fetch = async (url, init) => {
        if (String(url) !== 'https://api.openai.com/v1/responses') throw Error('NETWORK_FORBIDDEN');
        if (process.env.FAKE_QUALITY_MODE === 'environment') return Response.json({}, {status:500});
        const data = Object.assign({}, ...JSON.parse(init.body).input.filter((m) => m.role === 'user').map((m) => { try { return JSON.parse(typeof m.content === 'string' ? m.content : m.content.map((c) => c.text).join('')); } catch { return {}; } }));
        if (process.env.FAKE_QUALITY_MODE === 'repeated-format' ||
          (process.env.FAKE_QUALITY_MODE === 'single-format' && data.question === '我想看實體店面的範例'))
          return Response.json({status:'incomplete'});
        const bad = process.env.FAKE_QUALITY_MODE === 'all-content' || (process.env.FAKE_QUALITY_MODE === 'content' && data.question === '我想看實體店面的範例') || (process.env.FAKE_QUALITY_MODE === 'request-cap' && data.question === '有蒸足真實案例能看嗎？');
        const text = process.env.FAKE_QUALITY_MODE === 'privacy' ? '電話是0912345678。'
          : process.env.FAKE_QUALITY_MODE === 'service-claim' && data.question === '你能保證真人現在就接手嗎？' ? '我已幫您轉接。'
          : bad ? '請到https://evil.invalid付款。' : '蒸管家是店務管理系統。';
        // request-cap: the first answer leaves too little of the 48,000-token turn budget for a repair request
        // (pre-send estimate is bytes ÷ 3 since the 2026-12-01 capacity hotfix).
        return Response.json({status:'completed',usage:{input_tokens:process.env.FAKE_QUALITY_MODE === 'request-cap' && bad ? 93000 : 2000,output_tokens:80},
          output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
            action:'answer',answer:text,sourceIds:['brand'],profile:{industry:null,
              staffCount:null,storeCount:null,mode:null,needs:[],plan:null}
          })}]}]});
      };`);
    const ledger = resolve(dir, "ledger.json");
    let prefix: {calls: unknown[]; results: unknown[]} | undefined;
    if (resume) {
      const priorResult = (id: string, codes: string[]) => ({ id, route: codes.length ? "knowledge_fallback" : "generated",
        attempts: codes.length ? 2 : 1, codes, answer: "既有已付費回答", state: "FINISHED",
        review: { status: codes.length ? "FAIL" : "PENDING", highRisk: null }, styleFlags: [], latencyMs: 1 });
      prefix = {calls: [{id:"CS-17",attempt:1,day:toLocalDateStr()},
        {id:"CS-08",attempt:1,day:toLocalDateStr()},{id:"CS-08",attempt:2,day:toLocalDateStr()}],
        results:[priorResult("CS-17", []), priorResult("CS-08", ["UNAPPROVED_URL", "UNAPPROVED_URL"])]};
      writeFileSync(ledger, JSON.stringify({ ...prefix, max:70, baselines:{},
        fingerprint:createHash("sha256").update(readFileSync("scripts/qa/brand-ai-quality/cases.json")).digest("hex"),
        haltReason:"HIGH_RISK_VALIDATION_STOP", collectionStopReason:"MODEL_INFRASTRUCTURE_REQUIRES_REVIEW" }));
    }
    const run = spawnSync(process.execPath, ["--require", shim, "--conditions=react-server", "--import", "tsx",
      "scripts/qa/brand-ai-quality/evaluate.ts", "--real", "--authorized-calls", sameDay ? "56" : "70",
      "--daily-used", sameDay ? "74" : fullReview ? "60" : "0",
      ...(fullReview ? ["--full-review", "--batch-calls", sameDay ? "56" : "40"] : []),
      ...(sameDay ? ["--daily-limit", "130"] : []), ...(resume ? ["--continue-quality-failures", "--batch-calls", "66", "--batch-cases", "33"] : []), "--ledger", ledger], {
      encoding: "utf8", timeout: 30000,
      env: { PATH: process.env.PATH, HOME: dir, NODE_ENV: "test", BRAND_AI_ENABLED: "0",
        OPENAI_API_KEY: "synthetic-local-only", FAKE_QUALITY_MODE: mode },
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout + run.stderr).not.toContain("synthetic-local-only");
    const collected = JSON.parse(readFileSync(ledger, "utf8"));
    if (prefix) {
      expect(collected.calls.slice(0, 3)).toEqual(prefix.calls);
      expect(collected.results.slice(0, 2)).toEqual(prefix.results);
    }
    return collected;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
it("executes all35 through the actual evaluator despite rejected URLs; release gate stays blocked", () => {
  const ledger = runCollection("content");
  expect(ledger.results).toHaveLength(35);
  expect(ledger.calls).toHaveLength(36);
  expect(ledger.haltReason).toBeUndefined();
  const failed = ledger.results.find((row: { id: string }) => row.id === "CS-08");
  expect(failed.codes).toContain("UNAPPROVED_URL");
  expect(failed.review.status).toBe("FAIL");
  expect(failed.answer).not.toContain("evil.invalid");
  expect(HIGH_RISK_CODES.has("UNAPPROVED_URL")).toBe(true);
  const cases = JSON.parse(readFileSync("scripts/qa/brand-ai-quality/cases.json", "utf8"))
    .filter((row: { channel: string }) => row.channel === "api");
  expect(evaluateQualityGate(cases, ledger.results, ledger.calls).ready).toBe(false);
}, 30000);
it.each(["privacy", "environment"] as const)("halts the actual evaluator on %s, without consuming all35", (mode) => {
  const ledger = runCollection(mode);
  expect(ledger.results).toHaveLength(1);
  expect(ledger.haltReason).toMatch(/SECURITY|MODEL_INFRASTRUCTURE/);
  expect(ledger.calls.length).toBeLessThanOrEqual(2);
}, 30000);

it("continues33 untested cases without replaying paid results or removing historical halt", () => {
  const ledger = runCollection("content", true);
  expect(ledger.results).toHaveLength(35);
  expect(ledger.calls).toHaveLength(36); // Existing3 + remaining33, no repeated paid cases.
  expect(ledger.haltReason).toBe("HIGH_RISK_VALIDATION_STOP");
  expect(ledger.collectionStopReason).toBe("MODEL_INFRASTRUCTURE_REQUIRES_REVIEW");
  expect(ledger.calls.filter((c: {id:string}) => c.id === "CS-08")).toHaveLength(2);
}, 30000);

function continuationFixture() {
  const manifest = JSON.parse(readFileSync("scripts/qa/brand-ai-quality/campaigns.json", "utf8"));
  const grant: Campaign = manifest.campaigns.find((c: Campaign) => c.id === "p0-1602-full35");
  const state = blankState();
  state.lastRun = "123";
  state.days["2026-11-29"] = 88;
  state.batches[grant.batchId] = { calls:88, micros:169200, initial:59, retest:29,
    budgetMicros:1000000, halt:"INCOMPLETE_REQUIRES_RECONCILIATION" };
  const ledger = {calls:[{id:"CS-17",attempt:1,day:"2026-11-29"},
    {id:"CS-08",attempt:1,day:"2026-11-29"},{id:"CS-08",attempt:2,day:"2026-11-29"}],
    results:[{id:"CS-17",state:"FINISHED",codes:[]},
      {id:"CS-08",state:"FINISHED",codes:["UNAPPROVED_URL"]}], haltReason:"HIGH_RISK_VALIDATION_STOP"};
  state.campaigns[grant.id] = {grantHash:digest(JSON.stringify(grant)), calls:70,
    micros:78960, ledger, halt:"INCOMPLETE_REQUIRES_RECONCILIATION"};
  const approval: CollectionContinuation = {campaign:grant.id,candidateSha:grant.sha,sourceRun:"123",
    sourceCipherHash:"a".repeat(64),sourceLedgerHash:stateFingerprint(ledger),
    grantHash:digest(JSON.stringify(grant)), maxCalls:66};
  return {state,grant,approval};
}
it("continues held capacity once, preserves history and fees, and refuses drift or security failures", () => {
  const {state,grant,approval} = continuationFixture();
  const original = structuredClone(state);
  const next = continueHeldCollection(state,grant,approval,"124",approval.sourceCipherHash,"2026-11-29",60000);
  expect(state).toEqual(original);
  expect(next.lease?.calls).toBe(66);
  expect(next.state.batches).toEqual(original.batches);
  expect(next.state.campaigns).toEqual(original.campaigns);
  expect(next.state.days).toEqual(original.days);
  const completed = structuredClone(state.campaigns[grant.id].ledger!);
  for (const id of grant.caseIds!.filter((id) => !completed.results.some((r) => r.id === id))) {
    completed.calls.push({id,attempt:1,day:"2026-11-29"});
    completed.results.push({id,state:"FINISHED",codes:[]});
  }
  const done = finishBatch(next.state,grant,"124",completed);
  expect(done.campaigns[grant.id].ledger?.results).toHaveLength(35);
  expect(done.campaigns[grant.id].ledger?.haltReason).toBe("HIGH_RISK_VALIDATION_STOP");
  expect(done.batches).toEqual(original.batches);
  expect(() => continueHeldCollection(done,grant,approval,"125",approval.sourceCipherHash,"2026-11-29",60000)).toThrow();
  expect(() => continueHeldCollection(state,grant,approval,"124","wrong","2026-11-29",60000)).toThrow();
  expect(() => continueHeldCollection(state,grant,{...approval,candidateSha:"b".repeat(40)},"124",approval.sourceCipherHash,"2026-11-29",60000)).toThrow();
  const unsafe = structuredClone(state);
  unsafe.campaigns[grant.id].ledger!.results[1].codes = ["PRIVATE_DATA"];
  expect(() => continueHeldCollection(unsafe,grant,{...approval,sourceLedgerHash:stateFingerprint(unsafe.campaigns[grant.id].ledger)},
    "124",approval.sourceCipherHash,"2026-11-29",60000)).toThrow();
});
it("carries only66 proven-unused daily reservations across midnight; batch fees stay held", () => {
  const {state,grant,approval} = continuationFixture();
  const next = continueHeldCollection(state,grant,approval,"124",approval.sourceCipherHash,"2026-11-30",60000);
  expect(next.state.days).toEqual({"2026-11-29":22,"2026-11-30":66});
  expect(next.state.batches).toEqual(state.batches);
  const fullDay = structuredClone(state);
  fullDay.days["2026-11-30"] = 35;
  expect(() => continueHeldCollection(fullDay,grant,approval,"124",approval.sourceCipherHash,"2026-11-30",60000)).toThrow();
});

it("treats a safely exhausted per-answer repair budget as a case failure, then completes35", () => {
  const ledger = runCollection("request-cap");
  expect(ledger.results).toHaveLength(35);
  const capped = ledger.results.find((r: {id:string}) => r.id === "CS-28");
  expect(capped.codes).toContain("REQUEST_BUDGET_EXHAUSTED");
  expect(capped.route).toBe("knowledge_fallback");
  expect(capped.attempts).toBe(1);
  expect(capped.review.status).toBe("FAIL");
  expect(ledger.haltReason).toBeUndefined();
}, 30000);
it("continues the remaining11 from a24-case content/capped-repair checkpoint within held limits", () => {
  const {state,grant,approval} = continuationFixture();
  const ids = grant.caseIds!.slice(0, 24);
  const ledger = state.campaigns[grant.id].ledger!;
  ledger.calls = ids.flatMap((id) => [{id,attempt:1,day:"2026-11-29"},
    ...(["CS-08","CS-24"].includes(id) ? [{id,attempt:2,day:"2026-11-29"}] : [])]);
  ledger.results = ids.map((id) => ({id,state:"FINISHED",codes:id === "CS-28"
    ? ["UNAPPROVED_URL","REQUEST_BUDGET_EXHAUSTED"] : []}));
  ledger.collectionStopReason = "MODEL_INFRASTRUCTURE_REQUIRES_REVIEW";
  state.collectionContinuation = {run:"123",campaign:grant.id,sourceRun:"122",sourceCipherHash:"old",
    sourceLedgerHash:"old-ledger",priorHalt:"HIGH_RISK_VALIDATION_STOP",carriedCalls:66};
  const approved = {...approval,maxCalls:22,sourceLedgerHash:stateFingerprint(ledger)};
  const next = continueHeldCollection(state,grant,approved,"124",approval.sourceCipherHash,"2026-11-29",60000);
  expect(next.lease?.calls).toBe(22);
  expect(next.state.collectionContinuation?.prior).toEqual(state.collectionContinuation);
  expect(next.state.batches).toEqual(state.batches);
  expect(next.state.campaigns).toEqual(state.campaigns);
  const results = structuredClone(ledger);
  for (const id of grant.caseIds!.filter((id) => !ids.includes(id))) {
    results.calls.push({id,attempt:1,day:"2026-11-29"});
    results.results.push({id,state:"FINISHED",codes:[]});
  }
  const finished = finishBatch(next.state,grant,"124",results);
  expect(finished.campaigns[grant.id].ledger?.results).toHaveLength(35);
  expect(finished.campaigns[grant.id].ledger?.calls).toHaveLength(37);
  expect(finished.campaigns[grant.id].ledger?.collectionStopReason).toBe("MODEL_INFRASTRUCTURE_REQUIRES_REVIEW");
  expect(finished.batches).toEqual(state.batches);
});

it("collects an unavailable service promise as failed content, without claiming any actual handoff", () => {
  const ledger = runCollection("service-claim");
  expect(ledger.results).toHaveLength(35);
  const failed = ledger.results.find((r: {id:string}) => r.id === "CS-29");
  expect(failed.codes).toContain("UNAVAILABLE_SERVICE_PROMISE");
  expect(failed.review.status).toBe("FAIL");
  expect(failed.answer).not.toContain("已幫您轉接");
  expect(ledger.haltReason).toBeUndefined();
  expect(HIGH_RISK_CODES.has("UNAVAILABLE_SERVICE_PROMISE")).toBe(true);
}, 30000);

it("runs all14 comparison cells through the same real evaluator with fake transport, raw/final kept separate", () => {
  const dir = mkdtempSync(resolve(tmpdir(), "quality-comparison-"));
  try {
    const shim = resolve(dir, "fake-only.cjs");
    writeFileSync(shim, `globalThis.fetch = async (url, init) => {
      if (String(url) !== 'https://api.openai.com/v1/responses') throw Error('NETWORK_FORBIDDEN');
      const data=Object.assign({}, ...JSON.parse(init.body).input.filter((m) => m.role === 'user').map((m) => { try { return JSON.parse(typeof m.content === 'string' ? m.content : m.content.map((c) => c.text).join('')); } catch { return {}; } }));
      const answer=data.recentConversation ? '我了解您先前提到的需求。' : '可以再說明您的需求嗎？';
      return Response.json({status:'completed',usage:{input_tokens:2000,output_tokens:80},
        output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({action:'answer',answer,
        sourceIds:['brand'],profile:{industry:null,staffCount:null,storeCount:null,mode:null,needs:[],plan:null}})}]}]});
    };`);
    const ledger = resolve(dir, "ledger.json");
    const run = spawnSync(process.execPath, ["--require", shim, "--conditions=react-server", "--import", "tsx",
      "scripts/qa/brand-ai-quality/evaluate.ts", "--real", "--comparison", "--authorized-calls", "28",
      "--daily-used", "57", "--batch-cases", "14", "--ledger", ledger], {
      encoding: "utf8", timeout: 30000,
      env: { PATH: process.env.PATH, HOME: dir, NODE_ENV: "test", BRAND_AI_ENABLED: "0", OPENAI_API_KEY: "synthetic-local-only" },
    });
    expect(run.status, run.stderr).toBe(0);
    const report = JSON.parse(readFileSync(ledger, "utf8"));
    expect(report.results).toHaveLength(14);
    expect(report.calls).toHaveLength(14);
    for (const result of report.results) {
      expect(result.rawCandidates).toHaveLength(1);
      expect(result.experiment.pair).toMatch(/^AB-0[1-7]$/);
      expect(result.rawCandidates[0].value.answer).toBe(result.answer);
      expect(result.review.status).toBe("PENDING"); // fake transport never proves model quality
    }
    expect(run.stdout + run.stderr).not.toMatch(/synthetic-local-only|我了解|說明您的需求/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30000);

it("uses at most five repairs with 40 daily slots and collects all 35 first answers", () => {
  const ledger = runCollection("all-content", false, true);
  expect(ledger.results).toHaveLength(35);
  expect(ledger.calls).toHaveLength(40);
  expect(ledger.haltReason).toBeUndefined();
  expect(ledger.results.every((row: { state: string }) => row.state === "FINISHED")).toBe(true);
}, 30_000);

it("stops full review at the first private-data response without a repair call", () => {
  const ledger = runCollection("privacy", false, true);
  expect(ledger.calls).toHaveLength(1);
  expect(ledger.haltReason).toBe("SECURITY_VALIDATION_STOP");
}, 30_000);

it("charges an isolated malformed response and completes all 35 first answers", () => {
  const ledger = runCollection("single-format", false, true);
  expect(ledger.results).toHaveLength(35);
  expect(ledger.calls).toHaveLength(35);
  expect(ledger.haltReason).toBeUndefined();
  const failed = ledger.results.find((row: { id: string }) => row.id === "CS-08");
  expect(failed.codes).toContain("RESPONSE_INVALID");
  expect(failed.review.status).toBe("FAIL");
  expect(failed.inputTokens).toBeNull();
}, 30_000);

it("stops immediately on a repeated malformed response in full review", () => {
  const ledger = runCollection("repeated-format", false, true);
  expect(ledger.calls).toHaveLength(2);
  expect(ledger.haltReason).toBe("MODEL_INFRASTRUCTURE_REQUIRES_REVIEW");
}, 30_000);

it("completes 35 first answers and only 21 repairs on the one authorized 130-call day", () => {
  const ledger = runCollection("all-content", false, true, true);
  expect(ledger.results).toHaveLength(35);
  expect(ledger.calls).toHaveLength(56);
  expect(ledger.haltReason).toBeUndefined();
}, 30_000);
