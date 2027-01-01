import {beforeEach,expect,it,vi} from 'vitest';
vi.mock('server-only',()=>({}));
const m=vi.hoisted(()=>({session:vi.fn(),cards:vi.fn(),rule:vi.fn(),templates:vi.fn(),sessionBatch:vi.fn(),staff:vi.fn()}));
vi.mock('@/lib/course-db',()=>({coursePrisma:{$queryRaw:m.staff,courseSession:{findFirst:m.session,findMany:m.sessionBatch},coursePointCard:{findMany:m.cards},courseTemplate:{findMany:m.templates}}}));
vi.mock('@/server/services/sports-staging-schedule',()=>({readSportsSessionRule:m.rule}));
import {readSportsRosterBalances} from '@/server/services/sports-roster-balance';
const card=(id:string,remaining:number,held=0)=>({id,remaining,storeId:'store',sportsMode:'ASSIGNED',sportsSubjectId:'dance',sportsCost:1,unit:'SESSION',planId:'plan',templateIds:['old'],nameSnapshot:'十堂舞蹈',requestKey:'normal',termSessionIds:[],members:[{customerId:'a'},{customerId:'b'}],bookings:[{pointCost:held}]});
beforeEach(()=>{vi.clearAllMocks();m.staff.mockResolvedValue([]);m.session.mockResolvedValue({id:'session',templateId:'current',startsAt:new Date('2099-10-28'),pointCost:1,template:{musicSubjectId:'dance'}});m.rule.mockResolvedValue({enrollment:'ASSIGNED',planId:null});m.cards.mockResolvedValue([]);m.templates.mockResolvedValue([{id:'current'},{id:'old'}]);});
it('uses the same subject balance for fixed and open learners, excluding unscoped cards',async()=>{
 m.rule.mockResolvedValue({enrollment:'OPEN',planId:null,payload:{students:[{customerId:'a',cardId:null}]}});
 m.cards.mockResolvedValue([card('assigned',10),{...card('open',20),sportsMode:'OPEN',sportsSubjectId:null,sportsCost:null}]);
 const {coursePrisma}=await import('@/lib/course-db');
 const session={id:'session',requestKey:'schedule',requestIndex:0};
 const bookings=[{customerId:'a',requestKey:'sports-fixed:session:a',session},{customerId:'b',requestKey:'self-booking',session}];
 const result=await readSportsRosterBalances('store','session',['a','b'],coursePrisma,undefined,bookings);
 expect(result.get('a')).toMatchObject({remaining:10});expect(result.get('b')).toMatchObject({remaining:10});
});
it('batches learners in the same store and displays remaining separately from shared holds',async()=>{
 m.cards.mockResolvedValue([card('card',10,3)]);
 const result=await readSportsRosterBalances('store','session',['a','b','a']);
 expect(m.cards).toHaveBeenCalledTimes(1);
 expect(m.cards.mock.calls[0][0].where).toMatchObject({storeId:'store',closedAt:null,members:{some:{customerId:{in:['a','b']}}},expiresAt:{gte:new Date('2099-10-28')}});
 expect(result.get('a')).toMatchObject({remaining:10,available:7,cost:1,unit:'SESSION',planName:'同項目方案合計'});expect(result.get('b')).toEqual(result.get('a'));
});
it('sums all eligible cards including an exhausted A1 and remaining A2',async()=>{m.cards.mockResolvedValue([card('empty',2,2),card('usable',8,1)]);expect((await readSportsRosterBalances('store','session',['a'])).get('a')?.remaining).toBe(10);});
it('never treats another subject or restricted term as usable rights',async()=>{m.cards.mockResolvedValue([{...card('wrong',10),sportsSubjectId:'yoga'},{...card('term',10),termSessionIds:['other']}]);expect((await readSportsRosterBalances('store','session',['a'])).size).toBe(0);});
it('shows insufficient remaining without pretending a booking or debit occurred',async()=>{m.cards.mockResolvedValue([card('empty',0)]);expect((await readSportsRosterBalances('store','session',['a'])).get('a')).toMatchObject({remaining:0,available:0});});
it('does no queries for an empty list and returns no inferred rights without a rule',async()=>{expect((await readSportsRosterBalances('store','session',[])).size).toBe(0);expect(m.session).not.toHaveBeenCalled();m.rule.mockResolvedValue(null);m.cards.mockResolvedValue([card('card',10)]);expect((await readSportsRosterBalances('store','session',['a'])).size).toBe(0);});

it('A1兩堂加A2十堂顯示12；其他項目及共用關聯不重複',async()=>{m.cards.mockResolvedValue([card('a1',2),card('a2',10),{...card('b',20),sportsSubjectId:'other'}]);const result=await readSportsRosterBalances('store','session',['a']);expect(result.get('a')).toMatchObject({remaining:12,available:12});});
it('shares only session metadata and always re-reads current cards and held amounts',async()=>{
 const {withReadRequestMemo}=await import('@/server/services/read-request-memo');
 m.cards.mockResolvedValueOnce([card('card',10,3)]).mockResolvedValueOnce([card('card',8,2)]);
 await withReadRequestMemo(async()=>{
  expect((await readSportsRosterBalances('store','session',['a'])).get('a')).toMatchObject({remaining:10,available:7});
  expect((await readSportsRosterBalances('store','session',['a'])).get('a')).toMatchObject({remaining:8,available:6});
 });

 expect(m.session).toHaveBeenCalledTimes(1);expect(m.templates).toHaveBeenCalledTimes(1);expect(m.cards).toHaveBeenCalledTimes(2);
});
it('uses joined member/hold reads only for the ordinary read client, retaining transaction reads',async()=>{
 const {coursePrisma}=await import('@/lib/course-db');
 await readSportsRosterBalances('store','session',['a']);expect(m.cards.mock.calls[0][0].relationLoadStrategy).toBe('join');
 const tx={...coursePrisma} as unknown as Parameters<typeof readSportsRosterBalances>[3];m.cards.mockClear();await readSportsRosterBalances('store','session',['a'],tx);expect(m.cards.mock.calls[0][0]).not.toHaveProperty('relationLoadStrategy');
});

import {withCourseCalendarRead} from '@/server/services/course-calendar-read-scope';
it('uses one month card read but checks each class date and never reuses a transaction balance',async()=>{
 const {coursePrisma}=await import('@/lib/course-db');
 const a={id:'a',templateId:'current',startsAt:new Date('2099-10-28'),pointCost:1,template:{musicSubjectId:'dance'}},b={...a,id:'b',startsAt:new Date('2099-12-28')};m.sessionBatch.mockResolvedValue([a,b]);m.cards.mockResolvedValue([{...card('rights',10,3),expiresAt:new Date('2099-11-01')}]);
 const result=await withCourseCalendarRead('store',['a','b'],()=>Promise.all(['a','b'].map(id=>readSportsRosterBalances('store',id,['a'],coursePrisma,['a','b']))));
 expect(result[0].get('a')).toMatchObject({remaining:10,available:7});expect(result[1].size).toBe(0);expect(result[0].has('b')).toBe(false);expect(m.cards).toHaveBeenCalledOnce();expect(m.sessionBatch).toHaveBeenCalledOnce();
 m.cards.mockClear();const tx={...coursePrisma} as unknown as Parameters<typeof readSportsRosterBalances>[3];
 await withCourseCalendarRead('store',['a'],()=>Promise.all([1,2].map(()=>readSportsRosterBalances('store','a',['a'],tx,['a','b']))));expect(m.cards).toHaveBeenCalledTimes(2);
});
it.each(['OPEN','ASSIGNED'])('aggregates A1/A2/A3 for %s and excludes B1/C2 and unauthorized coaches',async enrollment=>{
 m.rule.mockResolvedValue({enrollment,planId:null});
 m.cards.mockResolvedValue([card('A1',2,1),card('A2',5,2),card('A3',3),{...card('B1',50),sportsSubjectId:'B'},{...card('C2',50),sportsSubjectId:'C'},{...card('wrong-coach',90),plan:{chargeSettings:{kind:'plan',durationMinutes:60,trialPrice:null,trialDuration:null,providerIds:['other-coach']}}}]);
 expect((await readSportsRosterBalances('store','session',['a','a'])).get('a')).toMatchObject({remaining:10,available:7});
});
it('marks an unscoped old card for review rather than counting its balance',async()=>{m.cards.mockResolvedValue([{...card('old',19),sportsMode:'OPEN',sportsSubjectId:null,sportsCost:null}]);expect((await readSportsRosterBalances('store','session',['a'])).get('a')).toMatchObject({reviewRequired:true,remaining:0,byUnit:[]});});

it.each(['ASSIGNED','OPEN'])('shows the purchased 20-lesson universal balance for a checked special class in %s mode',async enrollment=>{
 m.rule.mockResolvedValue({enrollment,planId:null});
 m.session.mockResolvedValue({id:'session',templateId:'current',coachId:'coach',startsAt:new Date('2099-10-28'),pointCost:7,template:{musicSubjectId:'dance'}});
 const universal={...card('dance-20',20,2),sportsMode:'OPEN',sportsSubjectId:null,sportsCost:null,templateIds:[],plan:{storeId:'store',templateIds:['regular','basic','old'],chargeSettings:{kind:'plan',durationMinutes:60,trialPrice:null,trialDuration:null,providerIds:['coach']}}};
 m.cards.mockResolvedValue([universal]);
 expect((await readSportsRosterBalances('store','session',['a','b'])).get('a')).toMatchObject({remaining:20,available:18,cost:1,byUnit:[{remaining:20,available:18,cost:1}]});
 expect(m.cards.mock.calls[0][0].include.plan.select).toMatchObject({storeId:true,templateIds:true,chargeSettings:true});
 expect(universal.remaining).toBe(20);
 m.cards.mockResolvedValue([{...universal,plan:{...universal.plan,templateIds:['one-to-one']}}]);
 expect((await readSportsRosterBalances('store','session',['a'])).has('a')).toBe(false);
 m.cards.mockResolvedValue([{...universal,plan:{...universal.plan,chargeSettings:{...universal.plan.chargeSettings,providerIds:['other-coach']}}}]);
 expect((await readSportsRosterBalances('store','session',['a'])).has('a')).toBe(false);
});

 it('counts legacy cards with a teacher qualified for the scheduled item',async()=>{
  m.rule.mockResolvedValue({enrollment:'OPEN',planId:null});
  const session={id:'session',templateId:'current',coachId:'old-coach',startsAt:new Date('2099-10-28'),pointCost:7,template:{musicSubjectId:'dance'}};
  m.session.mockResolvedValue(session);
  const original={kind:'plan',durationMinutes:60,trialPrice:null,trialDuration:null,providerIds:['old-coach']};
  const universal={...card('old-universal',20,2),sportsMode:'OPEN',sportsSubjectId:null,sportsCost:null,templateIds:[],chargeSettingsSnapshot:original,plan:{storeId:'store',templateIds:['old'],chargeSettings:{...original,providerIds:[],providerScope:'QUALIFIED'}}};
  m.cards.mockResolvedValue([universal]);
  m.staff.mockResolvedValue([{courseQualifiedTemplateIds:['current']}]);
  expect((await readSportsRosterBalances('store','session',['a'])).get('a')).toMatchObject({remaining:20,available:18,cost:1});
  m.session.mockResolvedValue({...session,coachId:'new-coach'});
  expect((await readSportsRosterBalances('store','session',['a'])).get('a')?.available).toBe(18);
  m.staff.mockResolvedValue([{courseQualifiedTemplateIds:['other']}]);
  expect((await readSportsRosterBalances('store','session',['a'])).size).toBe(0);
  expect(universal).toMatchObject({remaining:20,bookings:[{pointCost:2}],chargeSettingsSnapshot:original});
 });

it('shows all three balances when the active plan and sold cards still use legacy teacher lists',async()=>{
 const legacy={kind:'plan',durationMinutes:60,trialPrice:null,trialDuration:null,providerIds:['old-coach']};
 m.session.mockResolvedValue({id:'session',templateId:'current',coachId:'new-coach',startsAt:new Date('2099-11-29'),pointCost:1,template:{musicSubjectId:'dance'}});
 m.staff.mockResolvedValue([{courseQualifiedTemplateIds:['current']}]);
 m.cards.mockResolvedValue(['a','b','c'].map(id=>({...card(id,10),members:[{customerId:id}],
  chargeSettingsSnapshot:legacy,plan:{chargeSettings:legacy}})));
 const result=await readSportsRosterBalances('store','session',['a','b','c']);
 expect([...result.values()].map(row=>row.available)).toEqual([10,10,10]);
 expect(m.staff).toHaveBeenCalledTimes(1);
});

it('batches legacy coach qualifications once for authorized calendar sessions and checks each class separately',async()=>{
 const {coursePrisma}=await import('@/lib/course-db');
 m.rule.mockResolvedValue({enrollment:'OPEN',planId:null});
 const original={kind:'plan',durationMinutes:60,trialPrice:null,trialDuration:null,providerIds:['old-coach']};
 const universal={...card('legacy',20,2),sportsMode:'OPEN',sportsSubjectId:null,sportsCost:null,templateIds:[],expiresAt:new Date('2200-01-01'),chargeSettingsSnapshot:original,plan:{storeId:'store',templateIds:['old'],chargeSettings:{...original,providerIds:[],providerScope:'QUALIFIED'}}};
 const a={id:'a',templateId:'current',coachId:'coach',startsAt:new Date('2099-10-28'),pointCost:7,template:{musicSubjectId:'dance'}},b={...a,id:'b',coachId:'coach-2'},c={...a,id:'c',templateId:'other'};
 // Calendar teaching aliases include their subject. All three classes are eligible by plan scope,
 // so the third class must be denied specifically by the coach qualification check.
 m.templates.mockResolvedValue(['current','old','other'].map(id=>({id,musicSubjectId:'dance'})));
 m.sessionBatch.mockResolvedValue([a,b,c]);m.cards.mockResolvedValue([universal]);m.staff.mockResolvedValue([{id:'coach',courseQualifiedTemplateIds:['current']},{id:'coach-2',courseQualifiedTemplateIds:['current']}]);
 const {courseCalendarRead}=await import('@/server/services/course-calendar-read-scope');
 const run=()=>withCourseCalendarRead('store',['a','b','c'],async()=>{
  const result=await Promise.all(['a','b','c'].map(id=>readSportsRosterBalances('store',id,['a'],coursePrisma,['a'])));
  const timings=courseCalendarRead(coursePrisma,'store')!.sharedReadTimings().filter(row=>row.stage==='sports-coach-qualifications');
  expect(timings).toHaveLength(1);expect(timings[0]).toMatchObject({uses:3,ok:true});
  return result;
 });
 const result=await run();expect(result[0].get('a')).toMatchObject({remaining:20,available:18,cost:1});expect(result[1]).toEqual(result[0]);expect(result[2].size).toBe(0);expect(m.staff).toHaveBeenCalledOnce();expect(m.staff.mock.calls[0].slice(1)).toEqual([['coach','coach-2'],'store']);expect(m.sessionBatch).toHaveBeenCalledOnce();
 m.staff.mockResolvedValue([]);expect((await run()).every(row=>row.size===0)).toBe(true);expect(m.staff).toHaveBeenCalledTimes(2);
 expect(universal).toMatchObject({remaining:20,bookings:[{pointCost:2}],chargeSettingsSnapshot:original});
});

it('never reads the outer calendar client from a transaction or custom qualification reader',async()=>{
 const {sportsCardCoachCheck}=await import('@/server/services/sports-card-coach');
 const original={kind:'plan',durationMinutes:60,trialPrice:null,trialDuration:null,providerIds:['old-coach']};
 const legacy={chargeSettingsSnapshot:original,plan:{chargeSettings:{...original,providerIds:[],providerScope:'QUALIFIED'}}};
 const staff=vi.fn().mockResolvedValue([{courseQualifiedTemplateIds:['current']}]);
 const sessionBatch=vi.fn();
 const tx={$queryRaw:staff,courseSession:{findMany:sessionBatch}} as unknown as Parameters<typeof sportsCardCoachCheck>[0];
 await withCourseCalendarRead('store',['a'],async()=>{
  const check=sportsCardCoachCheck(tx,'store','a');
  expect(await check(legacy,{templateId:'current',coachId:'coach'})).toBe(true);
  expect(await check(legacy,{templateId:'other',coachId:'coach'})).toBe(false);
  expect(staff).toHaveBeenCalledOnce();
  expect(staff.mock.calls[0].slice(1)).toEqual(['coach','store']);
  expect(sessionBatch).not.toHaveBeenCalled();
  expect(m.sessionBatch).not.toHaveBeenCalled();
  expect(m.staff).not.toHaveBeenCalled();
  // Even a minimal custom transaction reader without a session delegate remains valid.
  const rawOnly={$queryRaw:staff} as unknown as Parameters<typeof sportsCardCoachCheck>[0];
  expect(await sportsCardCoachCheck(rawOnly,'store','a')(legacy,{templateId:'current',coachId:'coach'})).toBe(true);
  expect(staff).toHaveBeenCalledTimes(2);
  expect(m.sessionBatch).not.toHaveBeenCalled();
  expect(m.staff).not.toHaveBeenCalled();
 });
});
