import 'server-only';
import type { Prisma } from '@prisma/client';
type PilotCheck = (tx: Prisma.TransactionClient) => Promise<boolean>;
import { createHmac } from 'node:crypto';
import { prisma } from '@/lib/db';
import { hasStoreFeature } from '@/lib/feature-gate';
import { FEATURES } from '@/lib/feature-flags';
import { hashDigitalButlerSensitiveValue } from '@/lib/digital-butler-crypto';
import { resolveMessengerOutboundPage } from '@/lib/messenger-outbound-page';
import { nextStep } from "./store-ai-next-step";
import { messengerTyping, sendMessengerMessages } from '@/lib/messenger';
import type { BrandAiEnv } from './brand-ai-provider';
import { storeAiServingGate, storeAiChannelDailyLimit } from './store-ai-serving';
import { readStoreAiModule } from './store-ai-module';
import { pendingQuestionSources } from "./store-ai-line-guidance";
import { aiOperatingPolicy } from './ai-operating-policy';
import { runStoreAiTrial, StoreAiTrialError, type TrialTurn } from './store-ai-trial';
import { HUMAN_SUPPORT_COMPLETION_ACTION_KEY, lockStoreAiConversation, openHumanSupportFromStoreAi } from './human-support-handoff';

type State = { invitedAt?: number; recent: TrialTurn[]; lastCustomerAt?: number };
type Outcome = 'REPLIED' | 'WAITED' | 'HUMAN_HANDOFF' | 'DUPLICATE' | 'REPLY_FAILED' | 'FAILED_BEFORE_ANSWER' | 'ERROR';
type Input = {
  storeId: string; storeSlug: string; pageId: string; senderId: string; messageId: string; text: string; occurredAt: Date;
  pilotHoldKey?: string; memberButton?: string;
  env?: BrandAiEnv; database?: typeof prisma; transport?: typeof fetch;
  reply?: typeof sendMessengerMessages; handoff?: typeof openHumanSupportFromStoreAi;
};
const TTL = 30 * 60_000;
const WINDOW = 24 * 60 * 60_000;

/** Separate channel, store, Page and PSID scopes. A Messenger id is never treated as a LINE/member identity. */
export function storeAiMessengerScopeKey(secret: string, storeId: string, pageId: string, senderId: string) {
  return createHmac('sha256', secret).update(JSON.stringify(['store-ai-messenger-v1', storeId, pageId, senderId])).digest('hex');
}

/** Text-only adapter over the existing AI engine. Off unless this exact store has an explicit server rollout. */
export async function prepareStoreAiMessengerTurn(input: Input): Promise<null | { held: boolean; canContinue?: PilotCheck; answer: (pendingQuestion?: string) => Promise<Outcome> }> {
  const { env = process.env, database = prisma } = input;
  if (!(env.STORE_AI_MESSENGER_STORE_IDS ?? '').split(',').map(s => s.trim()).includes(input.storeId) || !input.storeId) return null;
  const fresh = () => Number.isFinite(input.occurredAt.getTime()) && input.occurredAt.getTime() <= Date.now() + 60_000
    && Date.now() - input.occurredAt.getTime() < WINDOW;
  const text = input.text.trim();
  if (!fresh() || !text || text.length > 500 || !/^\d+$/.test(input.pageId) || !/^\d+$/.test(input.senderId)
    || !input.messageId || input.messageId.length > 200 || !env.MESSENGER_APP_SECRET?.trim()) return null;
  try {
    const settings = await storeAiServingGate(input.storeId, env, database);
    if (!settings) return null;
    const page = await resolveMessengerOutboundPage(input.storeId, input.storeSlug);
    if (!page.ready || page.pageId !== input.pageId) return null;
    const aiModule = await readStoreAiModule(input.storeId);
    if (!aiModule) return null;
    const key = storeAiMessengerScopeKey(env.MESSENGER_APP_SECRET, input.storeId, input.pageId, input.senderId);
    const eventId = createHmac('sha256', key).update(JSON.stringify(['event', input.messageId])).digest('hex');
    const row = await database.storeAiConversation.findUnique({ where: { scopeKey: key } });
    const live = row && row.expiresAt > new Date() ? row : null;
    const state = (live?.state as State | undefined) ?? { recent: [] };
    const senderHash = hashDigitalButlerSensitiveValue(input.senderId);
    const hasSupportDesk = await hasStoreFeature(input.storeId, FEATURES.DIGITAL_BUTLER);
    const cases = async (db: Pick<typeof database, 'digitalButlerLead'>) => hasSupportDesk ? db.digitalButlerLead.findMany({
      where: { storeId: input.storeId, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
        conversation: { provider: 'MESSENGER', channelAccountId: input.pageId, senderIdHash: senderHash } },
      orderBy: { id: 'asc' }, select: { id: true, status: true, assignedStaffId: true, updatedAt: true, lastContactedAt: true },
    }) : [];
    const heldBy = (leads: Awaited<ReturnType<typeof cases>>) => leads.some(lead => ['NEW', 'CONTACTING', 'QUOTED'].includes(lead.status) && (lead.status === 'NEW'
      || settings.humanHandoff.resume === 'MANUAL' || Date.now() - Math.max(lead.updatedAt.getTime(),
        lead.lastContactedAt?.getTime() ?? 0, state.lastCustomerAt ?? 0) < settings.humanHandoff.idleMinutes * 60_000));
    const initialCases = await cases(database);
    const held = heldBy(initialCases);
    const keepHeld = async () => {
      await database.storeAiConversation.upsert({ where: { scopeKey: key },
        create: { scopeKey: key, storeId: input.storeId, state: { ...state, lastCustomerAt: Date.now() }, expiresAt: new Date(Date.now() + WINDOW) },
        update: { state: { ...state, lastCustomerAt: Date.now() }, expiresAt: new Date(Date.now() + WINDOW), revision: { increment: 1 } },
      });
    };
    if (held) await keepHeld();
    let ownHandoff: string | null = null;
    const canContinue = async (db: Pick<typeof database, 'digitalButlerLead' | 'storeAiConversation'>) => {
      if (input.pilotHoldKey && await pilotHeld(input.pilotHoldKey, db)) return false;
      if (!fresh()) return false;
      const current = await cases(db);
      // Detect staff acting even if they already returned/closed the case during this turn.
      return ownHandoff !== null ? JSON.stringify(current) === ownHandoff
        : JSON.stringify(current) === JSON.stringify(initialCases) && !heldBy(current);
    };
    const answer = async (pendingQuestion?: string): Promise<Outcome> => {
      if (held) return 'HUMAN_HANDOFF';
      let answering = false, replying = false;
      const indicator = { pageId: input.pageId, pageAccessToken: page.accessToken,
        recipientId: input.senderId, authorization: page.authorization };
      let typing: Promise<void> | undefined;
      try {
        let result;
        const member = input.pilotHoldKey && process.env.MESSENGER_MEMBER_PILOT_USER_ID
          ? await import("./messenger-member-turn") : null;
        const memberTool = member?.messengerMemberTool();
        let privateMessage: import("@/lib/messenger").MessengerMessage | null = null;
        if (input.memberButton) {
          if (!member || !await canContinue(database)) return "HUMAN_HANDOFF";
          privateMessage = await member.messengerMemberButton(input, input.memberButton, () => canContinue(database));
          result = { text: "", outcome: "ANSWER", logId: null };
        } else {
          try {
            result = await runStoreAiTrial({ storeId: input.storeId, module: aiModule, actorUserId: 'messenger-customer',
              contextSources: pendingQuestionSources(pendingQuestion, 'Messenger'),
              channel: 'MSGR', webhookEventId: `msgr-${eventId}`, message: text, recent: state.recent,
              env, database, transport: input.transport, dailyLimit: storeAiChannelDailyLimit(env),
              customerLimit: { key, ...aiOperatingPolicy(env).customerHourly },
              onAnswering: () => {
                answering = true;
                if (input.pilotHoldKey && !typing) typing = messengerTyping(indicator, true);
              }, beforeOperation: () => canContinue(database),
              unverifiedNote: memberTool ? 'Messenger 會員服務由 messenger_member_service 獨立核驗及回覆。本人查詢或預約請呼叫該工具，勿自行宣稱成功。' : 'Messenger 粉專顧客，尚未驗證為本店會員：可一般諮詢及要求真人；不可依 PSID、姓名、電話推定會員或查詢、異動個人預約與權益。需要本人資料時由門市核對身分。',
              channelTools: [{ name: 'request_human_support', sourceId: 'tool-human-support',
                description: '顧客要求由真人、店長或專人接手對話時，使用既有客服待辦通知門市並暫停 AI；只依實際結果說明是否已轉接。',
                parameters: { type: 'object', additionalProperties: false, properties: {}, required: [] },
                run: async () => {
                  const outcome = await (input.handoff ?? openHumanSupportFromStoreAi)({ storeId: input.storeId,
                    provider: 'MESSENGER', channelAccountId: input.pageId, senderId: input.senderId, messageId: input.messageId,
                    webhookEventId: `msgr-${eventId}`, text, occurredAt: input.occurredAt });
                  if (outcome === 'OPENED' || outcome === 'ALREADY_OPEN') ownHandoff = JSON.stringify(await cases(database));
                  return { text: JSON.stringify({ handedOver: ownHandoff !== null, outcome }) };
                } }, ...(memberTool ? [memberTool.tool] : [])],
            });
            if (memberTool && !ownHandoff && await canContinue(database)) privateMessage = await memberTool.response(input,
              (!state.invitedAt || Date.now() - state.invitedAt > TTL) &&
              !/不用|不想|不需要|先不要|只想|不必|只查|謝謝|取消|改期|幫我約|不約|不要|先不|暫不|只問|就好|下次再/.test(text));
          } catch (error) {
            if ((error as { code?: string })?.code === 'P2002') return 'DUPLICATE';
            if (!(error instanceof StoreAiTrialError)) throw error;
            // Keep the common engine's limits; never retry the model or open a new claim.
            result = { text: '訊息已收到。目前 AI 自動回覆暫停，請留言或直接聯繫門市。', outcome: 'ANSWER', logId: null };
          }
        }
        const waited = !privateMessage && result.outcome === 'WAIT';
        // No model/store operation can claim success here: only the actual Send API result is delivered.
        const dispatch = await database.$transaction(async tx => {
          await lockStoreAiConversation(tx, input.storeId, senderHash);
          if (!(await canContinue(tx))) return null;
          if (waited) return { pending: Promise.resolve({ success: true }) };
          replying = true;
          let dispatched!: () => void;
          const started = new Promise<void>(resolve => { dispatched = resolve; });
          const pending = (input.reply ?? sendMessengerMessages)({ pageId: input.pageId, pageAccessToken: page.accessToken,
            recipientId: input.senderId, messages: [privateMessage ?? { text: result.text }], authorization: page.authorization,
            authorizationReader: tx, onDispatch: dispatched });
          // Await DB authorization while tx is alive; release only after HTTP starts (or a safe refusal/error).
          await Promise.race([started, pending]);
          return { pending };
        });
        const delivered = dispatch ? await dispatch.pending : null;
        if (result.logId) await database.storeAiTrialLog.update({ where: { id: result.logId },
          data: { ...(delivered === null ? { outcome: 'HELD' } : {}), diagnostics: {
            ...(await database.storeAiTrialLog.findUnique({ where: { id: result.logId }, select: { diagnostics: true } }))?.diagnostics as object,
            ...(waited ? {} : { delivered: delivered?.success === true }), ...(privateMessage ? { memberService: true } : { verifiedCustomer: false }),
          } } }).catch(() => undefined);
        if (!delivered) { await keepHeld(); return 'HUMAN_HANDOFF'; }
        if (!delivered.success) return 'REPLY_FAILED';
        // Only retain the public follow-up, never private answer text or a LIFF ticket.
        const followUp = privateMessage && [nextStep.create, nextStep.adjust].find(q => privateMessage?.text?.endsWith(q));
        if (privateMessage && !followUp) return 'REPLIED';
        const next: State = { invitedAt: followUp ? Date.now() : state.invitedAt,
          recent: followUp ? [{ speaker: 'assistant' as const, text: followUp }] :
          [...state.recent, { speaker: 'user' as const, text },
          ...(waited ? [] : [{ speaker: 'assistant' as const, text: result.text }])].slice(-6) };
        const expiresAt = new Date(Date.now() + TTL);
        // Context-save failure cannot turn a successful provider reply into a retry.
        if (row) await database.storeAiConversation.updateMany({ where: { scopeKey: key, revision: row.revision },
          data: { state: next, expiresAt, revision: { increment: 1 } } }).catch(() => undefined);
        else await database.storeAiConversation.create({ data: { scopeKey: key, storeId: input.storeId, state: next, expiresAt } }).catch(() => undefined);
        return waited ? 'WAITED' : 'REPLIED';
      } catch {
        return replying ? 'REPLY_FAILED' : answering ? 'ERROR' : 'FAILED_BEFORE_ANSWER';
      } finally {
        if (typing) {
          await typing;
          await messengerTyping(indicator, false);
        }
      }
    };
    return { held, answer, canContinue };
  } catch {
    // Explicitly enabled adapter failed to verify: do not let the fixed flow race a human or leak details.
    return { held: true, answer: async () => 'FAILED_BEFORE_ANSWER' };
  }
}

export async function pilotHeld(key: string, db: Pick<typeof prisma, 'storeAiConversation'> = prisma) {
  const hold = await db.storeAiConversation.findUnique({ where: { scopeKey: key }, select: { expiresAt: true } });
  return !!hold && hold.expiresAt.getTime() > Date.now();
}

export async function holdMessengerPilot(storeId: string, sender: string, scopeKey: string, expiresAt: Date) {
  await prisma.$transaction(async tx => {
    await lockStoreAiConversation(tx, storeId, hashDigitalButlerSensitiveValue(sender));
    const existing = await tx.storeAiConversation.findUnique({ where: { scopeKey }, select: { expiresAt: true } });
    if (existing && existing.expiresAt >= expiresAt) return;
    await tx.storeAiConversation.upsert({ where: { scopeKey },
      create: { scopeKey, storeId, expiresAt, state: { held: true } },
      update: { expiresAt, revision: { increment: 1 } },
    });
  });
}

/** Serialize each pilot message with staff takeover, releasing the pool slot at HTTP start. */
export async function dispatchPilotFixed(
  storeId: string, pageId: string, sender: string, key: string, conversationId: string | undefined,
  check: PilotCheck | undefined,
  deliver: (tx: Prisma.TransactionClient, started: () => void) => Promise<boolean>,
  database: typeof prisma = prisma,
) {
  const senderIdHash = hashDigitalButlerSensitiveValue(sender);
  const dispatch = await database.$transaction(async tx => {
    await lockStoreAiConversation(tx, storeId, senderIdHash);
    if (conversationId !== undefined) {
      const active = await tx.digitalButlerConversation.updateMany({
        where: { id: conversationId, storeId, provider: 'MESSENGER', channelAccountId: pageId, senderIdHash,
          status: { in: ['IN_PROGRESS', 'WAITING_INPUT'] } },
        data: { updatedAt: new Date() },
      });
      if (active.count !== 1) return null;
    }
    if (await pilotHeld(key, tx)) return null;
    if (check) {
      if (!(await check(tx))) return null;
    } else if (await tx.digitalButlerLead.findFirst({
      where: { storeId, completionActionKey: HUMAN_SUPPORT_COMPLETION_ACTION_KEY,
        status: { in: ['NEW', 'CONTACTING', 'QUOTED'] },
        conversation: { provider: 'MESSENGER', channelAccountId: pageId, senderIdHash } },
      select: { id: true },
    })) return null;
    let started!: () => void;
    const sent = new Promise<void>(resolve => { started = resolve; });
    const pending = deliver(tx, started);
    await Promise.race([sent, pending]);
    return { pending };
  });
  return dispatch ? await dispatch.pending : false;
}
