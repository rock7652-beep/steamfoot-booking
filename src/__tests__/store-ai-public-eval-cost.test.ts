import { describe, expect, it } from "vitest";
import { reserveRealModelRequest, unusedReservation } from "../../scripts/qa/brand-ai-quality/evaluation-cost";
import { PUBLIC_SEARCH_OUTPUT_TOKENS, PUBLIC_SEARCH_RESERVE_MICROS } from "../server/services/brand-ai-pricing";

const search = { model: "gpt-5.4-mini", store: false, tool_choice: "required", max_tool_calls: 2,
  max_output_tokens: PUBLIC_SEARCH_OUTPUT_TOKENS, tools: [{ type: "web_search", search_context_size: "low" }] };
const body = JSON.stringify(search);
const model = "gpt-6-luna";

describe("public-search real-model evaluation cost guard", () => {
  it("reserves the full shared search budget only in the explicit campaign", () => {
    expect(() => reserveRealModelRequest(body, model)).toThrow("REALMODEL_REQUEST_INVALID");
    expect(reserveRealModelRequest(body, model, true)).toBe(356864);
    expect(reserveRealModelRequest(body, model, true)).toBe(PUBLIC_SEARCH_RESERVE_MICROS);
  });
  it.each([
    { model }, { max_tool_calls: 3 }, { max_output_tokens: PUBLIC_SEARCH_OUTPUT_TOKENS + 1 }, { store: true },
    { tools: [{ type: "web_search", search_context_size: "low" }, { type: "web_search" }] },
    { tools: [{ type: "web_search_preview" }] }, { tool_choice: "auto" }, { max_tool_calls: undefined },
  ])("rejects out-of-scope search payload %j", changes => {
    expect(() => reserveRealModelRequest(JSON.stringify({ ...search, ...changes }), model, true)).toThrow("REALMODEL_REQUEST_INVALID");
  });
  it("settles one completed known search at the search model's rate including the tool fee", async () => {
    const make = (status: string, output: unknown[]) => Response.json({status, usage: {input_tokens: 1200, output_tokens: 100}, output});
    expect(await unusedReservation(make("completed", [{type: "web_search_call", status: "completed"}]), model, PUBLIC_SEARCH_RESERVE_MICROS, body))
      .toBe(PUBLIC_SEARCH_RESERVE_MICROS - 11350);
    expect(await unusedReservation(make("completed", []), model, PUBLIC_SEARCH_RESERVE_MICROS, body)).toBe(0);
    expect(await unusedReservation(make("incomplete", [{type: "web_search_call", status: "completed"}]), model, PUBLIC_SEARCH_RESERVE_MICROS, body)).toBe(0);
  });
  it("only releases the unused estimate after both search calls complete", async () => {
    const call = {type: "web_search_call", status: "completed"};
    const receipt = (output: unknown[]) => Response.json({
      status: "completed", usage: {input_tokens: 1200, output_tokens: 100}, output,
    });
    expect(await unusedReservation(receipt([call, call]), model, PUBLIC_SEARCH_RESERVE_MICROS, body))
      .toBe(PUBLIC_SEARCH_RESERVE_MICROS - 21350);
    expect(await unusedReservation(receipt([call, {...call, status: "in_progress"}]), model, PUBLIC_SEARCH_RESERVE_MICROS, body)).toBe(0);
  });
  it("leaves the ordinary main-model guard intact", () => {
    expect(reserveRealModelRequest(JSON.stringify({model, max_output_tokens: 100, tools: [{type: "function"}]}), model)).toBeGreaterThan(0);
  });
});
