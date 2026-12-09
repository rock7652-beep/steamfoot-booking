import { vi } from "vitest";
import { aiCallableTools } from "./ai-request";

/** Booking-change tools are offered only after the booking lookup ran in the same turn (AI Core Framework §3). */
export const AFTER_BOOKING_LOOKUP = new Set(["report_cannot_attend", "request_booking_change", "reschedule_booking", "change_booking_people", "move_some_people"]);
const LOOKUP_CALL_ID = "lookup";

const call = (name: string, args: Record<string, unknown>, callId: string) => Response.json({ status: "completed",
  usage: { input_tokens: 2000, output_tokens: 20 }, output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: callId }] });

/**
 * A scripted model that calls the given tools one per request, then answers. Like a real model, it looks up the
 * customer's bookings first when a booking-change tool is needed (its id comes from that lookup).
 */
export function scriptedToolTurns(calls: [string, Record<string, unknown>][], final: Response) {
  const transport = vi.fn<typeof fetch>();
  if (calls.some(([name]) => AFTER_BOOKING_LOOKUP.has(name)) && calls[0][0] !== "get_my_bookings")
    transport.mockResolvedValueOnce(call("get_my_bookings", {}, LOOKUP_CALL_ID));
  calls.forEach(([name, args], i) => transport.mockResolvedValueOnce(call(name, args, `c${i}`)));
  transport.mockResolvedValueOnce(final);
  return transport;
}

/** Outputs of the scripted tool calls in the last request, in order (the added booking lookup is left out). */
export function scriptedToolOutputs(transport: ReturnType<typeof vi.fn>) {
  const last = JSON.parse(String(transport.mock.calls.at(-1)![1]?.body));
  return (last.input as { type?: string; call_id?: string; output?: string }[])
    .filter((i) => i.type === "function_call_output" && i.call_id !== LOOKUP_CALL_ID)
    .map((i) => JSON.parse(i.output!));
}

/** Every tool name offered in any request of the turn. */
/** Tools the model could call in any request of the turn (allowed_tools when restricted; see ai-request.ts). */
export function offeredToolNames(transport: ReturnType<typeof vi.fn>) {
  return [...new Set(transport.mock.calls.flatMap((c) => aiCallableTools(String(c[1]?.body))))];
}
