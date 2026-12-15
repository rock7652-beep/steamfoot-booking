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

export function steamfootCareCanShare(text: string, previousReply: string): boolean {
  const offered = previousReply.includes(STEAMFOOT_CARE_HANDOFF_QUESTION);
  if (!isSteamfootCareTurn(text, previousReply)) return true;
  if (DECLINES_HANDOFF.test(text)) return false;
  return REQUESTS_HANDOFF.test(text) || (offered && AGREES_TO_OFFER.test(text.trim()));
}
