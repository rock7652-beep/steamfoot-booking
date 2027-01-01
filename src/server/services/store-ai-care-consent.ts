export const STEAMFOOT_CARE_CHECK_IN = "現在有好一些了嗎？";
export const STEAMFOOT_CARE_HANDOFF_QUESTION = "您同意讓我轉請店長一對一回覆嗎？";

const CARE_FEEDBACK = /睡不[好著]|不好睡|難入睡|睡得|夜醒|半夜醒|睡眠|失眠|身體不適|不舒服|暈眩|頭暈|看醫生|就醫|體驗後.{0,12}感受/;
const DECLINES_HANDOFF = /不要|不用|不想|不同意|先不用|先不要|不用了/;
const REQUESTS_HANDOFF = /(?:請|想|希望|麻煩|可以|能否|能不能).{0,8}(?:店長|真人|人工客服|專人).{0,8}(?:回覆|聯繫|聯絡|接手|跟我|聊)|(?:請|幫我|麻煩).{0,6}(?:轉接|轉給|轉請|轉).{0,5}(?:店長|真人|人工客服|專人)/;
const AGREES_TO_OFFER = /^(?:好|好的|好啊|好呀|可以|同意|我同意|願意|我願意|麻煩了)[\s！!。🙏👌👍]*$/u;

export function isSteamfootCareTurn(text: string, previousReply: string): boolean {
  return CARE_FEEDBACK.test(text)
    || previousReply.includes(STEAMFOOT_CARE_CHECK_IN)
    || previousReply.includes(STEAMFOOT_CARE_HANDOFF_QUESTION);
}

function hasExplicitCareHandoffConsent(text: string, previousReply: string): boolean {
  if (DECLINES_HANDOFF.test(text)) return false;
  return REQUESTS_HANDOFF.test(text) ||
    (previousReply.includes(STEAMFOOT_CARE_HANDOFF_QUESTION) && AGREES_TO_OFFER.test(text.trim()));
}

export function steamfootCareCanShare(text: string, previousReply: string): boolean {
  return !isSteamfootCareTurn(text, previousReply) || hasExplicitCareHandoffConsent(text, previousReply);
}

/** The model interprets intent; the tool owns the boundary between information and a durable staff task. */
export const STORE_REQUEST_AUTHORIZATION_PARAMETER = {
  type: "object",
  additionalProperties: false,
  properties: {
    basis: { type: "string", enum: ["delegated", "staff_followup", "health_consent", "not_authorized"],
      description: "delegated：顧客已委託此具體店務（含依前文已確認的委託、報名意願、付款憑證）；staff_followup：確有未完成的店務或客訴需門市處理。若轉傳私人身體資訊，僅限 health_consent：顧客已明確同意轉傳此資訊。純詢問（含查無資料）、未委託的意向或私密健康資訊未經同意均為 not_authorized，不呼叫此工具。" },
    consentQuote: { type: ["string", "null"], description: "health_consent 時逐字引用本輪顧客同意轉傳的原文；其他情形為 null。" },
  },
  required: ["basis", "consentQuote"],
};

/** Require an authorized operation and, for sensitive health sharing, evidence from the customer's own message.
 * The existing handoff-consent policy checks the quote and current turn, including refusals.
 * The model still interprets which information is private and whether there is actual delegated store work.
 */
export function canRelayStoreRequest(authorization: unknown, customerText: string, previousReply: string): boolean {
  if (!authorization || typeof authorization !== "object" || Array.isArray(authorization)) return false;
  const { basis, consentQuote } = authorization as { basis?: unknown; consentQuote?: unknown };
  if (basis === "delegated" || basis === "staff_followup") return consentQuote === null;
  return basis === "health_consent" && typeof consentQuote === "string"
    && consentQuote.trim().length > 0 && customerText.includes(consentQuote)
    && hasExplicitCareHandoffConsent(customerText, previousReply)
    && hasExplicitCareHandoffConsent(consentQuote, previousReply);
}
