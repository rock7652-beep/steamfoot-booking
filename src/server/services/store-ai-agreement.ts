import "server-only";
import { coursePrisma } from "@/lib/course-db";
import { courseAgreementDraftSchema, courseAgreementLeaveText } from "@/lib/course-agreement";
import type { BrandKnowledge } from "./brand-ai-knowledge";
import { readBeautyAgreementProfile, readCourseAgreementProfile } from "./course-agreement-profile";

const MAX_FIELD = 200;
/**
 * A term is given whole or not at all: a prefix of a longer rule could drop its exceptions, conditions or fees and
 * read as unconditional (Codex #1703). A longer term is named but withheld, so the model relays instead of answering.
 */
const LONG_TERM = "（條款較長，未列出全文；顧客問到時不依此回答，轉達門市確認）";
const clip = (text: string | undefined) => {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t.length > MAX_FIELD ? LONG_TERM : t;
};

/**
 * M5 K4: the leave, make-up, pause and refund terms of the store's active (published) service agreement, read only
 * when one is published. Taken from the version's own settings snapshot (what customers sign), field by field: never
 * the parties, responsible person, contacts, privacy notice or signatures. The agreement's profile must match the
 * store's current agreement profile (music, fitness or beauty; an omitted snapshot profile is music), the same check
 * the public agreement page makes (versionForToken): a store that changed between music and fitness keeps no
 * inapplicable terms (Codex #1703).
 */
export async function storeAgreementKnowledge(storeId: string, module: "course" | "beauty", course: typeof coursePrisma = coursePrisma):
  Promise<BrandKnowledge | null> {
  const setting = await course.courseAgreementSetting.findUnique({ where: { storeId },
    select: { activeVersion: { select: { version: true, settingsSnapshot: true } } } });
  const parsed = setting?.activeVersion ? courseAgreementDraftSchema.safeParse(setting.activeVersion.settingsSnapshot) : null;
  if (!parsed?.success) return null;
  const d = parsed.data, stored = d.profile ?? "MUSIC", beauty = stored === "BEAUTY";
  if (beauty !== (module === "beauty")) return null;
  const current = beauty ? await readBeautyAgreementProfile(storeId) : await readCourseAgreementProfile(storeId);
  if (current !== stored) return null;
  const leave = clip(beauty ? courseAgreementLeaveText(d.leave).replaceAll("課程開始", "預約服務開始").replaceAll("上課", "預約服務")
    : courseAgreementLeaveText(d.leave));
  const refund = clip(beauty ? d.beauty?.refundRule : d.profile === "FITNESS" ? d.fitness?.refundRule : "") ||
    (d.profile === "FITNESS" || beauty ? "" : "依教育部《短期補習班設立及管理準則》及所在地主管機關規定辦理，辦理解約後一個月內退款。");
  const lines = [
    leave && `${beauty ? "取消或改期期限" : "請假期限"}：${leave}`,
    clip(d.leaveChannel) && `${beauty ? "取消或改期" : "請假"}聯絡管道：${clip(d.leaveChannel)}`,
    clip(d.makeup) && `${beauty ? "取消或改期處理" : "補課方式"}：${clip(d.makeup)}`,
    clip(d.groupRule) && `團體課規則：${clip(d.groupRule)}`,
    clip(d.lateRule) && `遲到：${clip(d.lateRule)}`,
    clip(d.pauseRule) && `${beauty ? "暫停或中止服務" : "暫停課程"}：${clip(d.pauseRule)}`,
    refund && `${beauty ? "取消中止及退費" : "退費"}：${refund}`,
  ].filter((line): line is string => !!line);
  if (!lines.length) return null;
  return { id: "agreement-terms", title: `服務約定（第 ${setting!.activeVersion!.version} 版，顧客簽署的條款）`, url: "",
    text: `${lines.join("\n")}\n以上依門市已發布的約定；個別情況或約定沒寫到的，轉達門市確認。` };
}
