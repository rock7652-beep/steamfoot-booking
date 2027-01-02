import { storeAiClockTimes } from "./store-ai-customer-habits";
import type { AiDialogueTool } from "./brand-ai-provider";
import { STORE_AI_CONFIRM_TTL_MS, type StoreAiSession } from "./store-ai-operation";

const RESCHEDULE_TOOLS = new Set(["reschedule_booking", "move_some_people"]);
/** What the customer asks for, stated by the model; the tool decides from it whether the manager is told. */
const REQUESTED_BOOKING_CHANGES = ["PEOPLE", "SPLIT", "RESCHEDULE", "OTHER"];
export const BOOKING_CHANGE_KIND_PARAMETER = { type: "string", enum: [...REQUESTED_BOOKING_CHANGES, "NONE"],
  description: "本輪顧客要求的調整：PEOPLE 人數或換人、SPLIT 同行者分開處理、RESCHEDULE 整筆改期、OTHER 其他；只詢問結果或要求先不處理為 NONE" };
export const isRequestedBookingChange = (kind: unknown) => REQUESTED_BOOKING_CHANGES.includes(kind as string);
/** What the customer means this turn, stated by the model in the move itself; the server checks it against the facts.
 *  Kept short: a member's fullest turn is close to the request ceiling. */
export const MOVE_REQUEST = { type: "string", enum: ["MOVE", "AGREE", "ASK", "HOLD"] };
export const MOVE_REQUEST_PARAMETER = { ...MOVE_REQUEST, description: "AGREE 同意上則確認、MOVE 改、ASK 問、HOLD 不改" };

const GUARDED_TOOLS = new Set([...RESCHEDULE_TOOLS, "request_booking_change", "relay_customer_request", "request_human_support"]);
const SLOT_ERRORS = new Set(["SLOT_NOT_AVAILABLE", "slot_full", "slot_closed"]);
const ASSENT = /^(?:好(?:的)?|可以|對|正確|確認|是)[，,。！!\s]*(?:麻煩幫我改|就改這個時間)?[。！!\s]*$/;

export function activeStoreAiRescheduleChoice(session: StoreAiSession) {
  const pending = session.pendingRescheduleChoice;
  return pending && Date.now() - pending.at <= STORE_AI_CONFIRM_TTL_MS ? pending : undefined;
}

const CHOICE_WORDS = ["改到", "改成", "改至", "我選", "就選"];

/** The clock times the customer wrote. One quoted before a change instruction is not its destination. */
function namedTimes(message: string) {
  const choice = Math.max(...CHOICE_WORDS.map(word => message.lastIndexOf(word)));
  return storeAiClockTimes(message.slice(Math.max(choice, 0)).normalize("NFKC"));
}
/** One time only; an unqualified 「4點」 reads as 04:00 or 16:00 and still counts as one. */
const singleTime = (times: Set<string>) => new Set([...times].map(t => `${Number(t.slice(0, 2)) % 12}:${t.slice(3)}`)).size === 1;
/** Every number the customer wrote for the destination belongs to this date and time; any other one is asked about first. */
function numbersMatch(message: string, args: Record<string, unknown>) {
  const choice = Math.max(0, ...CHOICE_WORDS.map(word => message.lastIndexOf(word)));
  const [year, month, day] = String(args.date).split("-").map(Number);
  const [hour, minute] = String(args.time).split(":").map(Number);
  let sameDate = true;
  // Dates are compared as dates, so the 4 of 「1/4」 never passes as four o'clock.
  const rest = message.slice(choice).normalize("NFKC")
    .replace(/(?:(\d{4})\s*[-/年]\s*)?(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*[號日]?|(\d{1,2})\s*[號日]/g, (_, y, m, d, only) => {
      sameDate &&= (!y || Number(y) === year) && (only ? Number(only) === day : Number(m) === month && Number(d) === day);
      return " ";
    });
  return sameDate && (rest.match(/\d+/g) ?? []).every(n => [hour, hour % 12 || 12, minute].includes(Number(n)));
}
const declined = (text: string) => !explicitChange(text, false);

function explicitChange(text: string, confirm: boolean) {
  return !/不要|別改|不改|不用改/.test(text) && (!confirm || !/或是|或者|有空|有位|有名額|[?？]/.test(text));
}

const aboutReschedule = (reply: string) => /改期|想改到|可改/.test(reply);
/**
 * The customer answers a reschedule reply by holding it: every move would be refused below, so neither a move, a store
 * task nor (unless they name a time) a slot lookup is offered this turn. Their bookings and a person stay available.
 */
const heldReschedule = (message: string, previousReply: string) => aboutReschedule(previousReply) && !explicitChange(message, false);
const HELD_TOOLS = new Set([...RESCHEDULE_TOOLS, "request_booking_change", "relay_customer_request"]);
export function offeredWithoutHeldReschedule<T extends { name: string }>(tools: T[], message: string, previousReply: string): T[] {
  if (!heldReschedule(message, previousReply)) return tools;
  const namesTime = storeAiClockTimes(message.normalize("NFKC")).size > 0;
  return tools.filter((tool) => !HELD_TOOLS.has(tool.name) && (namesTime || tool.name !== "get_available_slots"));
}

function customerSelectedSlot(message: string, args: Record<string, unknown>) {
  // Require a single explicit date and 24-hour time after alternatives were offered.
  // An affirmative reply, a list of times, or times quoted by the model do not select a slot.
  const text = message.normalize("NFKC");
  const dates = [...text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)];
  const times = [...text.matchAll(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/g)];
  return dates.length === 1 && times.length === 1 && dates[0][0] === args.date && times[0][0] === args.time
    && (text.trim() === `${args.date} ${args.time}` || CHOICE_WORDS.some(word => text.slice(0, dates[0].index).trimEnd().endsWith(word)))
    && explicitChange(text, true);
}

/** After a slot refusal, accept an alternative only from the latest customer message. */
export function guardStoreAiRescheduleChoice(tool: AiDialogueTool, session: StoreAiSession, message: string, previousReply = ""): AiDialogueTool {
  if (!GUARDED_TOOLS.has(tool.name)) return tool;
  const reschedule = RESCHEDULE_TOOLS.has(tool.name);
  return { ...tool, run: async (raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    const pending = activeStoreAiRescheduleChoice(session);
    const sameBooking = pending && args.bookingId === pending.bookingId;
    const assent = ASSENT.test(message.trim());
    // A read-only availability check can give the model alternatives without calling a write tool.
    // The last reply may restrict a vague assent but can never authorize an action.
    const unselectedChoices = assent && aboutReschedule(previousReply)
      && /額滿|沒有(?:可用)?名額|沒有空位|無法改期|不可用/.test(previousReply);
    const rescheduleRelay = pending && tool.name === "relay_customer_request"
      && (/改期|改到|改至|時段|\d{1,2}[:：]\d{2}/.test(String(args.summary ?? ""))
        || (Array.isArray(args.operations) && args.operations.some((op) => op?.intent === "RESCHEDULE")));
    const preview = session.pendingBooking;
    // The model reads the wording; a refusal to move still stands whatever it declares.
    const wantsMove = reschedule && (args.request === "MOVE" || args.request === "AGREE") && !declined(message);
    const times = reschedule ? namedTimes(message) : new Set<string>();
    const namedTime = typeof args.time === "string" && times.has(args.time);
    const changeWord = CHOICE_WORDS.some(word => message.includes(word));
    const unqualified = explicitChange(message, true);
    // Agreeing is not asking for a move: a customer who now wants another slot never confirms the earlier preview, even
    // when the model repeats its old arguments.
    const agreed = wantsMove && unqualified && args.request === "AGREE" && numbersMatch(message, args)
      && (namedTime || (times.size === 0 && !changeWord));
    const selectedPreview = preview && (!pending || preview.at >= pending.at) && preview.turn < session.turn
      && Date.now() - preview.at <= STORE_AI_CONFIRM_TTL_MS
      && preview.bookingId === args.bookingId && preview.date === args.date && preview.time === args.time
      && (tool.name === "reschedule_booking" ? preview.kind === "RESCHEDULE" : preview.kind === "PEOPLE")
      && (assent || agreed);
    // A status check or a held change must not even create a new pending confirmation.
    if (reschedule && !sameBooking && !selectedPreview && (typeof args.time !== "string" || !wantsMove)) {
      return { text: JSON.stringify({ executed: false, bookingChanged: false, error: "REVIEW_REQUIRED",
        reason: "顧客這次沒有要求改到這個時間，改期未送出，也沒有交給門市；原預約維持不變。" }) };
    }
    // After a refused slot, the customer's own single alternative in any wording is a choice; 「好」 or a list is not.
    const namedAlternative = wantsMove && unqualified && namedTime && singleTime(times);
    // The manager notice is not a way around the same refusal: a whole-booking move the customer declined is not relayed.
    if (tool.name === "request_booking_change" && args.kind === "RESCHEDULE" && !explicitChange(message, false)) {
      return { text: JSON.stringify({ bookingChanged: false, managerNotified: false, error: "CHANGE_NOT_REQUESTED",
        reason: "顧客這次沒有要求改期，未通知門市；原預約維持不變。" }) };
    }
    const vagueHandoff = pending && assent && (tool.name === "relay_customer_request" || tool.name === "request_human_support");
    if ((unselectedChoices && !selectedPreview) || rescheduleRelay || vagueHandoff
      || (sameBooking && (!reschedule || !(selectedPreview || customerSelectedSlot(message, args) || namedAlternative)))) {
      return { text: JSON.stringify({ executed: false, bookingChanged: false, managerNotified: false, requestRecorded: false,
        bookingId: pending?.bookingId, error: "RESCHEDULE_SLOT_CHOICE_REQUIRED",
        reason: "原預約維持不變。請顧客指定要改到哪一天、幾點（例如 YYYY-MM-DD HH:mm），再處理或轉達門市。" }) };
    }
    // Only a plain change instruction naming this time, or an exact preview the customer agreed to, writes directly.
    // Every other wording is understood by the model but previewed and confirmed first: a misread status question
    // (「請確認 16:00 那筆改期的進度」) or the model's own confirm=true never moves a booking.
    const previewOnly = reschedule && args.confirm === true && !selectedPreview
      && !(sameBooking ? customerSelectedSlot(message, args) : namedTime && unqualified && changeWord && numbersMatch(message, args));
    const result = await tool.run(previewOnly ? { ...args, confirm: false } : raw);
    if (reschedule && typeof args.bookingId === "string") {
      try {
        const outcome = JSON.parse(result.text);
        if (previewOnly && outcome && typeof outcome === "object" && outcome.executed !== true && !outcome.error)
          return { ...result, text: JSON.stringify({ ...outcome, needsCustomerConfirmation: true,
            reason: outcome.reason ?? "尚未改期，原預約維持不變。先向顧客確認新的日期與時間，同意後再改" }) };
        if (outcome.executed === false && SLOT_ERRORS.has(outcome.error)) {
          session.pendingRescheduleChoice = { bookingId: args.bookingId, at: Date.now() };
          if (session.pendingBooking?.bookingId === args.bookingId) session.pendingBooking = undefined;
        }
      } catch {
        // An unreadable tool result is handled by the existing tool-result validation.
      }
    }
    return result;
  } };
}
