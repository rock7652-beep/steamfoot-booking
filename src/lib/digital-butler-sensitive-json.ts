import { Prisma } from "@prisma/client";

const SENSITIVE_KEY =
  /(?:phone|mobile|tel|email|line(?:User)?Id|identity|^contact$|contact[-_ ]?(?:phone|mobile|tel|email|id|identity))/i;
const TAIWAN_MOBILE = /(?:^|\D)(?:\+?886|0)9\d{8}(?!\d)/;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const LINE_USER_ID = /\bU[0-9a-f]{32}\b/i;

/** Sensitive answers belong only in the encrypted phone columns, never JSON. */
export class DigitalButlerSensitiveAnswerError extends Error {
  constructor() {
    super("DIGITAL_BUTLER_SENSITIVE_ANSWER_JSON_REJECTED");
  }
}

function hasSensitiveString(value: string): boolean {
  const compact = value.replace(/[\s()\-]/g, "");
  return TAIWAN_MOBILE.test(compact) || EMAIL.test(value) || LINE_USER_ID.test(value);
}

function assertSafe(value: unknown): void {
  if (typeof value === "string") {
    if (hasSensitiveString(value)) throw new DigitalButlerSensitiveAnswerError();
    return;
  }
  if (Array.isArray(value)) {
    value.forEach(assertSafe);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, nestedValue] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) throw new DigitalButlerSensitiveAnswerError();
      assertSafe(nestedValue);
    }
  }
}

/**
 * Defends both service and repository boundaries against accidental PII copies
 * in `submittedAnswers`; phone values must be supplied through encrypted fields.
 */
export function assertDigitalButlerSubmittedAnswersSafe(
  submittedAnswers: Prisma.InputJsonValue,
): void {
  assertSafe(submittedAnswers);
}

/**
 * Masks contact and account identifiers in text a person reads elsewhere (a LINE report), keeping the rest: the same
 * mobile, email and LINE ID rules as above, plus landlines, national ID numbers and long digit runs (bank accounts,
 * cards). A date (8 digits) and an amount (grouped with commas) are not long digit runs.
 */
const MASKED = "［已隱藏］";
/** A date (2027-01-01, with or without a time after it) is not an identifier. */
const DATE_LIKE = /^\d{4}-\d{1,2}-\d{1,2}(?:\s\d{1,2})?$/;
const keepDates = (match: string) => (DATE_LIKE.test(match.trim()) ? match : MASKED);
const MASK_RULES: [RegExp, (match: string, ...groups: string[]) => string][] = [
  [new RegExp(EMAIL.source, "gi"), () => MASKED],
  [new RegExp(LINE_USER_ID.source, "gi"), () => MASKED],
  [/[A-Z][12]\d{8}(?!\d)/g, () => MASKED], // national ID
  // An account number, or its last digits: the label stays, the digits go.
  [/(帳號|帳戶|卡號|末[四五六]碼|後[四五六]碼)([:：\s]*)\d[\d\s-]{2,}\d/g, (_m, label: string, gap: string) => `${label}${gap}${MASKED}`],
  [/\(0\d{1,2}\)\s?\d{3,4}[\s-]?\d{3,4}(?!\d)/g, () => MASKED], // (03)5551234
  [/(?:\+?886[\s-]?|(?<!\d)0)\d(?:[\s-]?\d){7,9}(?!\d)/g, keepDates], // mobile and landline numbers, spaced or not
  [/(?<!\d)\d(?:[\s-]?\d){8,}(?!\d)/g, keepDates], // any other run of 9+ digits: bank accounts, cards
];
export function maskSensitiveIdentifiers(text: string): string {
  return MASK_RULES.reduce((out, [rule, replace]) => out.replace(rule, replace as (match: string) => string), text);
}
