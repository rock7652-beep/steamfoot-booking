// Concrete remaining #1713 cases. Seeded read fixtures are not purchase/settlement evidence;
// the unchanged native-service evidence is retained separately. No product test routes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { verifySession } from './browser.mjs';

const require = createRequire(import.meta.url);
export async function prepareRemainingUI({ db, identities, url, appRoot }) {
  const { PrismaClient: Course } = require('../../../generated/course-client');
  const { PrismaClient: Beauty } = require('../../../generated/beauty-client');
  const course = new Course({ datasourceUrl: url }), beauty = new Beauty({ datasourceUrl: url });
  const fixtures = {};
  try {
    const ddl = execFileSync(join(appRoot, 'node_modules/.bin/prisma'), ['migrate','diff','--from-empty','--to-schema-datamodel','beauty-prisma/schema.prisma','--script'], { cwd: appRoot, encoding: 'utf8', stdio: ['ignore','pipe','ignore'], env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: url, DIRECT_URL: url } });
    for (const sql of ddl.split(';').map(value => value.trim()).filter(Boolean)) await db.$executeRawUnsafe(sql);
    for (const mod of ['steam','sports','music','beauty']) {
      const member = identities.find(i => i.key === mod + '-customer'), owner = identities.find(i => i.key === mod + '-owner');
      const storeId = member.storeId, customerId = member.customerId;
      const staff = await db.staff.findUniqueOrThrow({ where: { userId: owner.userId }, select: { id: true } });
      await db.store.update({ where: { id: storeId }, data: { plan: 'ALLIANCE' } });
      await db.customer.update({ where: { id: customerId }, data: { name: `QA ${mod} Member` } });
      if (mod === 'sports') await db.storeFeatureEntitlement.create({ data: { storeId, featureKey: 'business.fitness', status: 'ENABLED' } });
      const name = `QA ${mod} Six`;
      fixtures[mod] = { storeId, customerId, staffId: staff.id, name, total: 6 };
      if (mod === 'steam') {
        const plan = await db.servicePlan.create({ data: { storeId, name, category: 'PACKAGE', price: 6000, sessionCount: 6 } });
        const wallet = await db.customerPlanWallet.create({ data: { storeId, customerId, planId: plan.id, purchasedPrice: 6000, totalSessions: 6, remainingSessions: 5, startDate: new Date('2026-07-01'), expiryDate: new Date('2031-01-01') } });
        const source = await db.booking.create({ data: { storeId, customerId, bookingDate: new Date('2026-07-07'), slotTime: '10:00', bookingStatus: 'NO_SHOW', noShowPolicy: 'DEDUCTED', customerPlanWalletId: wallet.id, servicePlanId: plan.id, revenueStaffId: staff.id } });
        await db.walletSession.createMany({ data: Array.from({ length: 6 }, (_, index) => ({ walletId: wallet.id, sessionNo: index+1, status: index ? 'AVAILABLE' : 'COMPLETED', ...(index ? {} : { bookingId: source.id, completedAt: new Date('2026-07-07T02:00Z') }) })) });
        const credit = await db.makeupCredit.create({ data: { storeId, customerId, originalBookingId: source.id, isUsed: true, expiredAt: new Date('2031-01-01') } });
        const child = await db.booking.create({ data: { storeId, customerId, bookingDate: new Date('2026-07-14'), slotTime: '10:00', bookingStatus: 'CONFIRMED', isMakeup: true, makeupCreditId: credit.id, revenueStaffId: staff.id } });
        await db.bookingMakeupCredit.create({ data: { storeId, customerId, bookingId: child.id, makeupCreditId: credit.id } });
        await db.transaction.create({ data: { storeId, customerId, revenueStaffId: staff.id, customerPlanWalletId: wallet.id, planId: plan.id, transactionType: 'PACKAGE_PURCHASE', amount: 6000 } });
        Object.assign(fixtures[mod], { cardId: wallet.id, sourceId: source.id, childId: child.id });
      } else if (mod === 'sports' || mod === 'music') {
        const room = await course.courseRoom.create({ data: { storeId, name: 'QA room' } });
        const template = await course.courseTemplate.create({ data: { storeId, name: 'QA class', durationMinutes: 60, pointCost: 1, capacity: 3 } });
        const plan = await course.coursePointPlan.create({ data: { storeId, name, points: 6, price: 6000, validDays: 365, unit: 'SESSION', templateIds: [template.id], ...(mod === 'music' ? { musicTerms: 1, musicTermSizes: [6] } : {}) } });
        const card = await course.coursePointCard.create({ data: { storeId, planId: plan.id, nameSnapshot: name, unit: 'SESSION', remaining: 5, expiresAt: new Date('2031-01-01'), requestKey: name, musicTermSizes: mod === 'music' ? [6] : [], members: { create: { customerId } } } });
        const sessions = [];
        for (const date of ['2026-07-07','2026-07-14']) sessions.push(await course.courseSession.create({ data: { storeId, roomId: room.id, templateId: template.id, coachId: staff.id, nameSnapshot: 'QA class', startsAt: new Date(date+'T02:00Z'), endsAt: new Date(date+'T03:00Z'), pointCost: 1, capacity: 3, requestKey: date, requestIndex: 0, createdById: owner.userId } }));
        const booking = (sessionId, cardId, requestKey, status) => ({ storeId, sessionId, cardId, requestKey, status, customerId, customerName: `QA ${mod} Member`, operatorUserId: owner.userId, operatorName: 'QA Owner', pointCost: 1 });
        const source = await course.courseBooking.create({ data: booking(sessions[0].id, card.id, 'ui-original', 'NO_SHOW') });
        const coupon = await course.coursePointCard.create({ data: { storeId, planId: plan.id, nameSnapshot: 'QA makeup', unit: 'SESSION', remaining: 1, expiresAt: new Date('2031-01-01'), requestKey: 'no-show-makeup:'+source.id, members: { create: { customerId } } } });
        const child = await course.courseBooking.create({ data: booking(sessions[1].id, coupon.id, 'ui-makeup', 'RESERVED') });
        await course.coursePointEntry.createMany({ data: [ { storeId, cardId: card.id, kind: 'GRANT', points: 6, actorUserId: owner.userId }, { storeId, cardId: card.id, bookingId: source.id, kind: 'DEBIT', points: 1, actorUserId: owner.userId }, { storeId, cardId: coupon.id, kind: 'GRANT', points: 1, actorUserId: owner.userId } ] });
        await course.coursePurchase.create({ data: { storeId, customerId, planId: plan.id, cardId: card.id, name, unit: 'SESSION', points: 6, price: 6000, validDays: 365, templateIds: [template.id], status: 'CONFIRMED', transferLastFive: '', requestKey: 'ui-paid', confirmedAt: new Date('2026-07-01'), ...(mod === 'music' ? { musicTermSizes: [6] } : {}) } });
        Object.assign(fixtures[mod], { cardId: card.id, sourceId: source.id, childId: child.id });
      } else {
        const service = await beauty.beautyService.create({ data: { storeId, name: 'QA service', duration: 60, price: 1000 } });
        const plan = await beauty.beautyPlan.create({ data: { storeId, name, sessions: 6, price: 6000, validDays: 365, serviceIds: [service.id] } });
        const card = await beauty.beautyCard.create({ data: { storeId, customerId, memberIds: [customerId], planId: plan.id, name, sessions: 6, remaining: 6, listPrice: 6000, paid: 6000, serviceIds: [service.id], allowShared: false, expiresAt: new Date('2031-01-01') } });
        await beauty.beautyPayment.create({ data: { storeId, cardId: card.id, kind: 'SALE', amount: 6000, method: 'OTHER', note: 'Synthetic readonly baseline', actorUserId: owner.userId } });
        Object.assign(fixtures[mod], { cardId: card.id });
      }
    }
  } finally { await Promise.all([course.$disconnect(), beauty.$disconnect()]); }
  return fixtures;
}

export async function verifyRemainingUI({ identities, activeRoles, fixtures, url, origin, add, save, isInterrupted = () => false }) {
  const { PrismaClient: Main } = require('@prisma/client'), db = new Main({ datasourceUrl: url });
  const actor = key => {
    const identity = identities.find(i => i.key === key), active = activeRoles.get(key);
    if (!identity || !active) throw Error('NATIVE_ROLE_UNAVAILABLE');
    active.page.setDefaultTimeout(20000); active.page.setDefaultNavigationTimeout(90000);
    return { identity, page: active.page };
  };
  let stage = 'START';
  const check = async (id, execute, extra = {}) => {
    if(isInterrupted()){add(id,'native-ui','BLOCKED',{reason:'EXECUTION_INTERRUPTED',...extra});save();return;}
    stage='START'; save();
    try { await execute(); add(id, 'native-ui', 'PASS', { level: 'native-authenticated-ui', ...extra }); }
    catch (error) { add(id, 'native-ui', isInterrupted() || ['NATIVE_ROLE_UNAVAILABLE'].includes(error.message) || error.name === 'TimeoutError' ? 'BLOCKED' : 'FAIL', { stage, detail: /strict mode violation/.test(error.message)?'LOCATOR_AMBIGUOUS':/net::/.test(error.message)?'NAVIGATION_ERROR':'ASSERTION_OR_TIMEOUT', reason: isInterrupted() ? 'EXECUTION_INTERRUPTED' : error.message === 'NATIVE_ROLE_UNAVAILABLE' ? error.message : 'NATIVE_UI_ASSERTION_FAILED', diagnostic: ['AssertionError','TimeoutError','Error'].includes(error.name) ? error.name : 'NATIVE_ERROR', ...(typeof error.actual === 'number' || typeof error.actual === 'boolean' ? { actual: error.actual } : {}), ...(typeof error.expected === 'number' || typeof error.expected === 'boolean' ? { expected: error.expected } : {}), ...extra }); }
    save();
  };
  const clickNative = async (page,button) => {
    await button.waitFor();
    await button.click();
  };
  const visit = async (page, path) => {
    const response = await page.goto(origin+path, { waitUntil: 'domcontentloaded' });
    stage='HTTP_'+response?.status(); assert.ok(response?.ok());
    await page.waitForLoadState('networkidle', { timeout: 45000 });
    return response;
  };
  try {
    for (const mod of ['steam','sports','music','beauty']) {
      const f = fixtures[mod];
      for (const role of ['owner','manager','customer']) await check(`${mod}.${role}.native-plan-rwd`, async () => {
        const { identity, page } = actor(mod+'-'+role);
        const path = role !== 'customer' ? mod === 'steam' ? `/dashboard/customers/${f.customerId}` : mod === 'beauty' ? `/dashboard/beauty?tab=${encodeURIComponent('顧客管理')}&customerId=${f.customerId}&studentTab=info` : `/dashboard/courses?view=customers&customerId=${f.customerId}&studentTab=info` : mod === 'steam' ? `/s/${f.storeId}/my-plans` : mod === 'beauty' ? `/s/${f.storeId}/beauty` : `/s/${f.storeId}/book?view=plans`;
        await visit(page, path); await verifySession(page, identity);
        if (mod === 'beauty' && role === 'customer') {
          await clickNative(page,page.getByRole('button',{name:'我的',exact:true}));
          await clickNative(page,page.getByRole('button',{name:/我的方案/}));
        }
        stage='PLAN_VISIBLE'; try { await page.getByText(f.name, { exact: false }).first().waitFor({ timeout: 45000 }); } catch(error) { stage=await page.getByRole('heading',{name:/^(發生錯誤|資料庫連線異常|系統設定不完整)$/}).count()?'NATIVE_PAGE_ERROR':'PLAN_NOT_VISIBLE';throw error; }
        for (const [width,height] of role !== 'customer' ? [[1366,900],[1920,1080],[1024,768],[768,1024]] : [[390,844],[360,740]]) {
          await page.setViewportSize({width,height});
          await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))));
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth>innerWidth+1), false);
        }
        await verifySession(page, identity);
        if (mod !== 'beauty') assert.ok(await page.locator('[data-makeup-state="SCHEDULED"]').count()>0);
      }, { module: mod, role, simulated: true });
      for(const staffRole of ['owner','manager']) await check(`${mod}.${staffRole}.cross-store-denial`, async () => {
        const { identity, page } = actor(mod+'-'+staffRole);
        const other = fixtures[mod === 'steam' ? 'sports' : 'steam'];
        const response = await page.goto(origin+`/dashboard/customers/${other.customerId}`, {waitUntil:'domcontentloaded'});
        await verifySession(page,identity);
        // Next can stream a soft-404 after sending the shell's 200 response.
        stage='DENIAL_HTTP_'+response.status();
        if(response.status()!==404 && new URL(page.url()).pathname===`/dashboard/customers/${other.customerId}`) await page.getByRole('heading',{name:/^(404|資料不存在|權限不足)$/}).waitFor();
        assert.equal(await page.getByText(`QA ${mod === 'steam' ? 'sports' : 'steam'} Member`,{exact:true}).count(),0);
      });
      await check(`${mod}.member.hq-role-denial`, async () => {
        const {identity,page} = actor(mod+'-customer');
        await page.goto(origin+`/hq/dashboard/stores/${f.storeId}/features`,{waitUntil:'domcontentloaded'});
        await verifySession(page,identity);
        assert.ok(!new URL(page.url()).pathname.startsWith('/hq/dashboard/'));
        assert.equal(await page.getByRole('heading',{name:'功能授權清單'}).count(),0);
      });
      await check(`${mod}.member.server-permission-denial`,async()=>{
        const {identity,page}=actor(mod+'-customer');
        const response=await page.context().request.post(origin+'/api/customer-labels/read',{data:{ids:[f.customerId],storeId:f.storeId}});
        stage='PERMISSION_HTTP_'+response.status(); assert.ok([400,403].includes(response.status()));
        const body=await response.json();stage='PERMISSION_ERROR_'+(typeof body.error==='string'&&/權限/.test(body.error)?'PERMISSION':typeof body.error==='string'&&/登入/.test(body.error)?'LOGIN':'OTHER');assert.match(body.error,/權限|登入|身分|此功能僅限員工使用|^目前無法完成此操作，請重新整理頁面再試；若持續發生，請聯繫店家協助$/);assert.equal(body.labels,undefined);
        await verifySession(page,identity);
      });
    }
    // HQ writes only the newly created disposable stores, using the actual native form.
    for (const mod of ['steam','sports','music','beauty']) {
      const f = fixtures[mod];
      for (const state of ['HIDDEN','LOCKED','ENABLED']) await check(`${mod}.hq.${state}`, async () => {
        const hq=actor('hq'), owner=actor(mod+'-owner');
        await visit(hq.page,`/hq/dashboard/stores/${f.storeId}/features`);
        await hq.page.getByLabel('搜尋功能').fill('顧客標籤');
        stage='HQ_EDITOR';
        await clickNative(hq.page,hq.page.locator('section.admin-striped-row').filter({has:hq.page.getByRole('heading',{name:'顧客標籤',exact:true})}).getByRole('button',{name:'修改',exact:true}));
        stage='HQ_SELECT'; const control=hq.page.locator('#customer_labels-override'); await control.selectOption(state);
        stage='HQ_SAVE'; await hq.page.getByRole('button',{name:'儲存',exact:true}).click();
        await hq.page.waitForFunction(() => !document.querySelector('button[type="submit"]')?.disabled);
        const limit=Date.now()+20000; let actual;
        do { actual=await db.storeFeatureEntitlement.findFirst({where:{storeId:f.storeId,featureKey:'customer_labels'},select:{status:true}}); if(actual?.status===state)break; await new Promise(ok=>setTimeout(ok,200)); } while(Date.now()<limit);
        assert.equal(actual?.status,state);
        await visit(owner.page,'/dashboard/settings');
        stage='SETTINGS_PRESENTATION'; const label=owner.page.getByText('顧客標籤',{exact:true});
        if(state==='HIDDEN')assert.equal(await label.count(),0);else assert.ok(await label.first().isVisible());
        const direct=await owner.page.goto(origin+'/dashboard/settings/customer-labels',{waitUntil:'domcontentloaded'});
        if(state==='ENABLED')assert.equal(direct.status(),200);
        else assert.ok(direct.status()===404||await owner.page.getByRole('heading',{name:'404',exact:true}).isVisible());
        await verifySession(owner.page,owner.identity);await verifySession(hq.page,hq.identity);
      });
    }
    await check('steam.makeup.native-completion-sync-and-receipt',async()=>{
      const f=fixtures.steam,owner=actor('steam-owner'),member=actor('steam-customer');
      const before=await db.transaction.findMany({where:{customerPlanWalletId:f.cardId},select:{id:true,amount:true}});
      assert.equal(before.length,1);assert.equal(Number(before[0].amount),6000);
      await visit(owner.page,`/dashboard/bookings?date=2026-07-14&bookingId=${f.childId}`);
      stage='COMPLETE_CONTROL'; await owner.page.getByRole('button',{name:'完成服務',exact:true}).click();
      const limit=Date.now()+20000;let status;
      do { status=(await db.booking.findUnique({where:{id:f.childId},select:{bookingStatus:true}}))?.bookingStatus;if(status==='COMPLETED')break;await new Promise(ok=>setTimeout(ok,200)); } while(Date.now()<limit);
      assert.equal(status,'COMPLETED');
      await visit(member.page,`/s/${f.storeId}/my-plans`);
      assert.ok(await member.page.locator('[data-makeup-state="COMPLETED"]').count()>0);
      assert.equal((await db.customerPlanWallet.findUnique({where:{id:f.cardId},select:{remainingSessions:true}})).remainingSessions,5);
      assert.deepEqual(await db.transaction.findMany({where:{customerPlanWalletId:f.cardId},select:{id:true,amount:true}}),before);
    });
  } finally { await db.$disconnect(); }
}
