import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { getAccessibleStores, validateStoreAccess } from "@/lib/store";
import { getStoreFeaturePresentation, hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { createStaffSessionStamp } from "@/lib/staff-session-security";
import { managerAllowed, resolveSelection, switchCommand, type parseControl } from "@/lib/brand-manager-policy";
import type { LineTextMessage } from "@/lib/line";

type Link = {userId:string; stamp:string; nonce:string; selected:string|null};
type Control = ReturnType<typeof parseControl>;
const random = () => randomBytes(16).toString("hex");
function digest(kind:string, value:string) {
  const key = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!key) throw Error("Missing auth key");
  return createHmac("sha256",key).update(JSON.stringify(["brand-manager-v1",kind,value])).digest("hex");
}

// Session validity plus Staff.updatedAt prevents a suspended staff record reviving an old link.
async function access(id:string) {
  const user = await prisma.user.findUnique({where:{id}, select:{
    id:true, role:true,status:true,passwordHash:true,updatedAt:true,
    staff:{select:{id:true,storeId:true,status:true,updatedAt:true,store:{select:{archivedAt:true}}}}
  }});
  if (!user?.staff || user.staff.store.archivedAt) return null;
  const session = createStaffSessionStamp(user);
  if (!session) return null;
  const staff = user.staff;
  const grant = user.role === "MANAGER" && !!await prisma.staffPermission.findFirst({
    where:{staffId:staff.id,granted:true,permission:"staff.manage"},select:{id:true}
  });
  if (!managerAllowed(user.role, grant)) return null;
  const actor = {id,role:user.role,staffId:staff.id,storeId:staff.storeId};
  const stamp = digest("stamp",session + staff.updatedAt.toISOString());
  const available = await getAccessibleStores(actor);
  const rows = await prisma.store.findMany({
    where:{id:{in:available.map(s=>s.id)}, archivedAt:null},
    select:{id:true,name:true,industryModule:true}
  });
  const states = await Promise.all(rows.map(async s=>({
    ...s, state:await getStoreFeaturePresentation(s.id, FEATURES.AI_BUTLER)
  })));
  const stores = states.filter(s=>s.state==="ENABLED");
  return {actor,stamp,stores,locked:states.some(s=>s.state==="LOCKED")};
}

export type LinkView = {state:"hidden"|"locked"|"ready"|"pending"|"linked"|"error"; code?:string; message?:string};
export async function manageLink(id:string, action:"status"|"start"|"confirm"|"remove", value:string):Promise<LinkView> {
  if (action==="remove") {
    await prisma.$executeRaw`DELETE FROM "BrandManagerLink" WHERE "userId"=${id}`;
    return {state:"ready",message:"已解除或取消連結。"};
  }
  const current = await access(id);
  const [row] = await prisma.$queryRaw<(Link & {linked:boolean; valid:boolean})[]>`
    SELECT "userId", stamp, nonce, selected, linked, expires > now() AS valid FROM "BrandManagerLink" WHERE "userId"=${id}`;
  if (!current?.stores.length) {
    if (row) return {state:"linked",message:"目前無使用權限，可解除舊連結。"};
    return {state:current?.locked?"locked":"hidden"};
  }
  const {stamp} = current;
  if (row?.linked) return {state:"linked",message:row.stamp===stamp?undefined:"帳號資料已異動，請解除後重新連結。"};
  if (action==="start") {
    const code=random();
    const n=await prisma.$executeRaw`INSERT INTO "BrandManagerLink" ("userId",stamp,nonce,challenge,expires)
      VALUES (${id},${stamp},${random()},${digest("code",code)},now()+interval '5 minutes')
      ON CONFLICT ("userId") DO UPDATE SET stamp=excluded.stamp,nonce=excluded.nonce,
        challenge=excluded.challenge,expires=excluded.expires,sender=NULL,proof=NULL
      WHERE NOT "BrandManagerLink".linked`;
    return n?{state:"pending",code}:{state:"linked"};
  }
  if (action==="confirm" && row?.valid && row.stamp===stamp && /^[0-9a-f]{12}$/i.test(value)) {
    const n=await prisma.$executeRaw`UPDATE "BrandManagerLink" SET linked=true,expires=NULL,proof=NULL
      WHERE "userId"=${id} AND stamp=${stamp} AND nonce=${row.nonce} AND NOT linked
        AND expires>now() AND proof=${digest("proof",value.toLowerCase())}`;
    if (n) return {state:"linked"};
  }
  return {state:row?.valid?"pending":"ready",message:action==="confirm"?"確認碼無效或已逾時，請重新核對。":undefined};
}

function message(text:string):LineTextMessage {return {type:"text",text};}
export async function managerTurn(senderId:string, control:Control):Promise<{reply?:LineTextMessage; scope?:string}> {
  const sender=digest("brand-line",senderId);
  if (control?.kind==="pair") {
    const proof=randomBytes(6).toString("hex");
    const n=control.token && await prisma.$executeRaw`UPDATE "BrandManagerLink"
      SET sender=${sender},proof=${digest("proof",proof)},challenge=NULL
      WHERE challenge=${digest("code",control.token)} AND NOT linked AND expires>now()
      AND NOT EXISTS (SELECT 1 FROM "BrandManagerLink" WHERE linked AND sender=${sender})`;
    return {reply:message(n?"請回到本人後台輸入確認碼 "+proof+"。請勿轉傳。":"請到後台設定取得新的連結碼，已連結者請先解除。")};
  }
  const [link]=await prisma.$queryRaw<Link[]>`SELECT "userId",stamp,nonce,selected FROM "BrandManagerLink" WHERE linked AND sender=${sender}`;
  const denied = control ? {reply:message("請登入蒸管家後台，在設定確認品牌 LINE 連結與權限。")} : {};
  if (!link) return denied;
  const ctx=await access(link.userId);
  if (!ctx || ctx.stamp!==link.stamp || !ctx.stores.length) return denied;
  const target=control?.target;
  const selected=resolveSelection(ctx.stores,link.selected,target);
  if (!selected || (target==="" && ctx.stores.length>1)) {
    if (!control) return {scope:digest("unselected",link.nonce)};
    const names=ctx.stores.map(s=>s.name);
    return {reply:{type:"text",text:"請選擇有權限的門市，或輸入「切換門市 店名」。\n"+names.join("、"),
      quickReply:{items:names.slice(0,13).map(name=>({type:"action",action:{type:"message",label:Array.from(name).slice(0,18).join(""),text:switchCommand+" "+name}}))}}};
  }
  await validateStoreAccess(ctx.actor,selected.id,"read");
  if (!await hasStoreFeature(selected.id,FEATURES.AI_BUTLER)) return denied;
  let nonce=link.nonce;
  if (selected.id!==link.selected) {
    nonce=random();
    const n=await prisma.$executeRaw`UPDATE "BrandManagerLink" SET selected=${selected.id},nonce=${nonce}
      WHERE sender=${sender} AND linked AND nonce=${link.nonce}`;
    if (!n) return denied;
  }
  if (control) return {reply:message("目前門市｜"+selected.name+"\n"+(ctx.actor.role==="OWNER"?"老闆":"店長")+" · "+(selected.id===ctx.actor.storeId?"本店":"分店唯讀")+"\n輸入「切換門市」可重新選擇。")};
  // No business records, capability tokens, store name or role enter the model.
  return {scope:digest("memory",JSON.stringify([nonce,selected.id,selected.industryModule]))};
}
