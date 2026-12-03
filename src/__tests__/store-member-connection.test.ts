import { beforeEach, describe, expect, it, vi } from "vitest";
const m=vi.hoisted(()=>({transaction:vi.fn(), lock:vi.fn(), candidates:vi.fn(), customer:vi.fn(), account:vi.fn(), userFind:vi.fn(), userCreate:vi.fn(), accountCreate:vi.fn(),accountFind:vi.fn(),captureFind:vi.fn(),captureCreate:vi.fn(),captureExpire:vi.fn(), customerUpdate:vi.fn(), links:vi.fn(), link:vi.fn(), linkCreate:vi.fn(), linkUpdate:vi.fn(), request:{findUnique:vi.fn(),findFirst:vi.fn(),upsert:vi.fn(),update:vi.fn(),updateMany:vi.fn()}, audit:vi.fn(),access:vi.fn(),config:vi.fn()}));
const tx={$queryRaw:m.lock,customer:{findMany:m.candidates,findFirst:m.customer,update:m.customerUpdate},account:{findUnique:m.account,findFirst:m.accountFind,create:m.accountCreate},user:{findUnique:m.userFind,create:m.userCreate},customerIdentityLink:{findMany:m.links,findFirst:m.link,create:m.linkCreate,update:m.linkUpdate},lineRebindRequest:{findFirst:m.captureFind,create:m.captureCreate,updateMany:m.captureExpire},storeMemberConnection:m.request,auditLog:{create:m.audit}};
vi.mock("@/lib/db",()=>({prisma:{$transaction:m.transaction}}));
vi.mock("@/lib/store-line-config",()=>({getConfiguredStoreLine:m.config,storeLineIdentityProvider:()=>"line-provider:901"}));
vi.mock("@/server/services/inventory",()=>({inventoryTransactionAccess:m.access}));
import {captureStoreMemberConnection,approveStoreMemberConnection} from "@/server/services/store-member-connection";
import type {InventoryContext} from "@/server/services/inventory";
const line="U"+"a".repeat(32), input={storeId:"a",destination:"channel",lineUserId:line,phone:"0912345678",timestamp:Date.now()};
const ctx={storeId:"a",user:{id:"staff",role:"OWNER"}} as unknown as InventoryContext;
beforeEach(()=>{vi.resetAllMocks();m.transaction.mockImplementation(async(work:(db:typeof tx)=>Promise<unknown>)=>work(tx));m.config.mockReturnValue({destination:"channel"});m.request.findUnique.mockResolvedValue(null);m.candidates.mockResolvedValue([{id:"c"}]);m.account.mockResolvedValue(null);m.userFind.mockResolvedValue({status:"ACTIVE",role:"CUSTOMER"});m.access.mockResolvedValue(()=>true);m.request.findFirst.mockResolvedValue({id:"r",storeId:"a",customerId:"c",phone:"0912345678",status:"PENDING",expiresAt:new Date(Date.now()+3600000),identityProvider:"line-provider:901",channelKey:"channel",lineUserId:line});m.customer.mockResolvedValueOnce({id:"c",phone:"0912345678",userId:null,lineUserId:null,mergedIntoCustomerId:null,identityLinks:[]}).mockResolvedValue(null);m.userCreate.mockResolvedValue({id:"u"});m.links.mockResolvedValue([]);});
describe("actual store membership confirmation service",()=>{
  it("phone entry only persists pending evidence; no User, Account, Customer or membership is written",async()=>{expect(await captureStoreMemberConnection({...input,timestamp:Date.now()})).toBe("pending");expect(m.request.upsert).toHaveBeenCalledWith(expect.objectContaining({create:expect.objectContaining({storeId:"a",customerId:"c"})}));expect(m.userCreate).not.toHaveBeenCalled();expect(m.customerUpdate).not.toHaveBeenCalled();expect(m.linkCreate).not.toHaveBeenCalled();});
  it("a lookup never includes another store",async()=>{await captureStoreMemberConnection({...input,timestamp:Date.now()});expect(m.candidates).toHaveBeenCalledWith(expect.objectContaining({where:{storeId:"a",phone:"0912345678",mergedIntoCustomerId:null}}));});
  it.each([{rows:[]},{rows:[{id:"one"},{id:"two"}]}])("ambiguous or missing customers stay unchanged",async ({rows})=>{m.candidates.mockResolvedValue(rows);expect(await captureStoreMemberConnection({...input,timestamp:Date.now()})).toBe("review");expect(m.request.upsert).not.toHaveBeenCalled();expect(m.customerUpdate).not.toHaveBeenCalled();});
  it("rejects stale webhook replay before DB access",async()=>{expect(await captureStoreMemberConnection({...input,timestamp:0})).toBe("review");expect(m.transaction).not.toHaveBeenCalled();});
  it("staff confirms one store only and audits; confirmed repeats make no further identity writes",async()=>{await approveStoreMemberConnection(ctx,"r","c");expect(m.linkCreate).toHaveBeenCalledWith({data:expect.objectContaining({storeId:"a",customerId:"c",userId:"u"})});expect(m.request.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:"APPROVED",confirmedByUserId:"staff"})}));expect(m.audit).toHaveBeenCalledOnce();m.request.findFirst.mockResolvedValue({status:"APPROVED"});await approveStoreMemberConnection(ctx,"r","c");expect(m.linkCreate).toHaveBeenCalledOnce();});
  it("reuses the existing member account after staff verifies the LINE customer",async()=>{m.customer.mockReset().mockResolvedValueOnce({id:"c",phone:"0912345678",userId:"existing",lineUserId:null,mergedIntoCustomerId:null,identityLinks:[{userId:"existing"}]}).mockResolvedValue(null);await approveStoreMemberConnection(ctx,"r","c");expect(m.userFind).toHaveBeenCalledWith({where:{id:"existing"},select:{status:true,role:true}});expect(m.userCreate).not.toHaveBeenCalled();expect(m.accountCreate).toHaveBeenCalledWith({data:{userId:"existing",provider:"line-provider:901",providerAccountId:line,type:"oauth"}});expect(m.linkCreate).toHaveBeenCalledWith({data:expect.objectContaining({storeId:"a",customerId:"c",userId:"existing"})});expect(m.request.update).toHaveBeenCalledWith({where:{id:"r"},data:expect.objectContaining({status:"APPROVED",centralUserId:"existing"})});});
  it("rebinds this store's LINE identity after staff confirms the same member",async()=>{const oldLine="U"+"b".repeat(32);m.customer.mockReset().mockResolvedValueOnce({id:"c",phone:"0912345678",userId:"existing",lineUserId:oldLine,mergedIntoCustomerId:null,identityLinks:[{id:"link-old",userId:"existing",provider:"line-provider:901",providerAccountId:oldLine}]}).mockResolvedValue(null);await approveStoreMemberConnection(ctx,"r","c");expect(m.accountCreate).toHaveBeenCalledWith({data:{userId:"existing",provider:"line-provider:901",providerAccountId:line,type:"oauth"}});expect(m.linkUpdate).toHaveBeenCalledWith({where:{id:"link-old"},data:{providerAccountId:line,lineUserId:line}});expect(m.linkCreate).not.toHaveBeenCalled();expect(m.customerUpdate).toHaveBeenCalledWith({where:{id:"c"},data:{lineUserId:line,lineLinkStatus:"LINKED",lineLinkSource:"STAFF",lineLinkedAt:expect.any(Date)}});expect(m.request.update).toHaveBeenCalledWith(expect.objectContaining({where:{id:"r"},data:expect.objectContaining({status:"APPROVED",centralUserId:"existing"})}));});
  it("refuses an existing LINE account owned by a different user",async()=>{m.customer.mockReset().mockResolvedValue({id:"c",phone:"0912345678",userId:"existing",lineUserId:null,mergedIntoCustomerId:null,identityLinks:[{userId:"existing"}]});m.account.mockResolvedValue({userId:"other",user:{status:"ACTIVE",role:"CUSTOMER"}});await expect(approveStoreMemberConnection(ctx,"r","c")).rejects.toThrow(/其他帳號/);expect(m.userCreate).not.toHaveBeenCalled();expect(m.accountCreate).not.toHaveBeenCalled();expect(m.customerUpdate).not.toHaveBeenCalled();});
  it("refuses a member record with multiple existing account owners",async()=>{m.customer.mockReset().mockResolvedValue({id:"c",phone:"0912345678",userId:"owner-a",lineUserId:null,mergedIntoCustomerId:null,identityLinks:[{userId:"owner-b"}]});await expect(approveStoreMemberConnection(ctx,"r","c")).rejects.toThrow(/多筆帳號連結/);expect(m.userFind).not.toHaveBeenCalled();expect(m.userCreate).not.toHaveBeenCalled();expect(m.accountCreate).not.toHaveBeenCalled();expect(m.customerUpdate).not.toHaveBeenCalled();});
  it("checks revoked staff permission inside transaction before reading evidence",async()=>{m.access.mockResolvedValue(()=>false);await expect(approveStoreMemberConnection(ctx,"r","c")).rejects.toThrow(/權限/);expect(m.request.findFirst).not.toHaveBeenCalled();});
  it("preserves a LINE identity owned by another Customer in the same store",async()=>{m.customer.mockReset().mockResolvedValueOnce({id:"c",phone:"0912345678",userId:null,lineUserId:null,mergedIntoCustomerId:null,identityLinks:[]}).mockResolvedValueOnce({id:"other"});await expect(approveStoreMemberConnection(ctx,"r","c")).rejects.toThrow(/其他顧客/);expect(m.customerUpdate).not.toHaveBeenCalled();});
});

it("staff messaging confirmation authorizes one first Login capture without copying its subject",async()=>{
 m.config.mockReturnValue(null);
 m.request.findFirst.mockResolvedValue({id:"r",storeId:"a",customerId:"c",phone:"0912345678",status:"PENDING",expiresAt:new Date(Date.now()+3600000),identityProvider:"line-messaging:channel",channelKey:"channel",lineUserId:line});
 m.accountFind.mockResolvedValue(null);m.link.mockResolvedValue(null);m.captureFind.mockResolvedValue(null);
 await approveStoreMemberConnection(ctx,"r","c");
 expect(m.captureExpire).toHaveBeenCalledWith({where:expect.objectContaining({status:{in:["PENDING_CAPTURE","CANDIDATE_CAPTURED"]},expiresAt:{lte:expect.any(Date)}}),data:{status:"EXPIRED",expiredAt:expect.any(Date)}});
 expect(m.captureCreate).toHaveBeenCalledWith({data:expect.objectContaining({customerId:"c",storeId:"a",createdByUserId:"staff",reason:"LIFF_LOGIN_FIRST_CAPTURE_V1",oldUserIdHash:null,status:"PENDING_CAPTURE"})});
 expect(m.captureCreate.mock.calls[0][0].data).not.toHaveProperty("candidateLineUserId");
 expect(m.accountCreate).toHaveBeenCalledWith({data:expect.objectContaining({provider:"line-messaging:channel"})});
});

it("does not consume a course phone confirmation through the notification approval action",async()=>{
 m.request.findFirst.mockResolvedValue({id:"r",storeId:"a",customerId:"c",phone:"0912345678",status:"PENDING",expiresAt:new Date(Date.now()+3600000),identityProvider:"line",channelKey:"course-phone:channel",lineUserId:"course-phone:verified-subject"});
 await expect(approveStoreMemberConnection(ctx,"r","c")).rejects.toThrow(/登入確認/);
 expect(m.accountCreate).not.toHaveBeenCalled();expect(m.customerUpdate).not.toHaveBeenCalled();
});
it("does not authorize replacement when a Login account already exists",async()=>{
 m.config.mockReturnValue(null);
 m.request.findFirst.mockResolvedValue({id:"r",storeId:"a",customerId:"c",phone:"0912345678",status:"PENDING",expiresAt:new Date(Date.now()+3600000),identityProvider:"line-messaging:channel",channelKey:"channel",lineUserId:line});
 m.accountFind.mockResolvedValue({id:"login"});m.link.mockResolvedValue(null);m.captureFind.mockResolvedValue(null);
 await approveStoreMemberConnection(ctx,"r","c");
 expect(m.captureCreate).not.toHaveBeenCalled();
});

it("preserves an active rebind of any kind when confirming messaging",async()=>{
 m.config.mockReturnValue(null);
 m.request.findFirst.mockResolvedValue({id:"r",storeId:"a",customerId:"c",phone:"0912345678",status:"PENDING",expiresAt:new Date(Date.now()+3600000),identityProvider:"line-messaging:channel",channelKey:"channel",lineUserId:line});
 m.accountFind.mockResolvedValue(null);m.link.mockResolvedValue(null);m.captureFind.mockResolvedValue({id:"active-migration"});
 await approveStoreMemberConnection(ctx,"r","c");
 expect(m.captureCreate).not.toHaveBeenCalled();
 expect(m.captureFind).toHaveBeenCalledWith({where:expect.objectContaining({status:{in:["PENDING_CAPTURE","CANDIDATE_CAPTURED"]}}),select:{id:true}});
});
