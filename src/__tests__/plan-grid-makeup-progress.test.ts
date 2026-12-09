import { expect, it, vi } from 'vitest';
import type { Prisma } from '../../generated/course-client';
import { steamMakeupProgress, type SteamProgressBooking } from '@/lib/steam-makeup-progress';
import { walletPlanProgress } from '@/lib/wallet-plan-progress';
import { readCourseProgressMakeups } from '@/server/services/course-progress-makeups';

type SteamTarget=NonNullable<SteamProgressBooking['generatedCredits'][number]['usedBooking']>;
const target = (status:SteamTarget['bookingStatus'] = 'PENDING'):SteamTarget => ({ id:'makeup',storeId:'store',customerId:'person',bookingDate:new Date('2026-07-14'),slotTime:'19:30',bookingStatus:status,isMakeup:true,people:1,attendedPeople:null });
function steam(status:SteamTarget['bookingStatus']='PENDING'):SteamProgressBooking {
  return { ...target('NO_SHOW'),id:'source',isMakeup:false,bookingDate:new Date('2026-07-07'),generatedCredits:[{
    id:'credit',storeId:'store',customerId:'person',originalBookingId:'source',isUsed:true,usedBooking:null,
    bookingLink:{storeId:'store',customerId:'person',booking:target(status)},
  }] };
}
it('Steam keeps the original debit date and number of cells across scheduling, completion and correction',()=>{
  const source=steam();
  const wallet={storeId:'store',customerId:'person',totalSessions:1,remainingSessions:0,sessions:[{id:'slot',status:'COMPLETED',completedAt:new Date('2026-07-07'),voidedAt:null,booking:source}]};
  expect(walletPlanProgress(wallet)).toMatchObject({total:1,completed:[{date:'2026-07-07T00:00:00.000Z',usageKind:'NO_SHOW',makeup:{state:'SCHEDULED'}}]});
  source.generatedCredits[0].bookingLink!.booking.bookingStatus='COMPLETED';
  expect(walletPlanProgress(wallet)).toMatchObject({completed:[{makeup:{state:'COMPLETED'}}]});
  source.generatedCredits[0].bookingLink!.booking.bookingStatus='NO_SHOW';
  expect(walletPlanProgress(wallet)).toMatchObject({completed:[{makeup:{records:[{status:'NO_SHOW'}]}}]});
  expect(steamMakeupProgress(source,1)?.state).toBeUndefined();
  source.bookingStatus='COMPLETED';
  expect(walletPlanProgress(wallet)).toMatchObject({completed:[{date:'2026-07-07T00:00:00.000Z'}]});
  expect(walletPlanProgress(wallet).available && JSON.stringify(walletPlanProgress(wallet))).not.toContain('makeup');
  expect(wallet.remainingSessions).toBe(0);
});
it.each(['CANCELLED','NO_SHOW'] as const)('Steam %s makeup does not claim scheduling or completion',status=>{
  expect(steamMakeupProgress(steam(status),1)?.state).toBeUndefined();
});
it('Steam supports the legacy credit relation and does not infer use from isUsed alone',()=>{
  const source=steam('COMPLETED'),credit=source.generatedCredits[0];
  credit.usedBooking=credit.bookingLink!.booking;credit.bookingLink=null;
  expect(steamMakeupProgress(source,1)?.state).toBe('COMPLETED');
  credit.usedBooking=null;
  expect(steamMakeupProgress(source,1)).toEqual({records:[]}); // includes expired/unreserved credits
  credit.isUsed=false;
  expect(steamMakeupProgress(source,1)?.state).toBeUndefined();
});
it.each(['store','customer','source','conflicting-legacy','partial-attendance'])('Steam rejects %s mismatches without guessing',kind=>{
  const source=steam('COMPLETED'),credit=source.generatedCredits[0];
  if(kind==='store')credit.bookingLink!.booking.storeId='foreign';
  if(kind==='customer')credit.customerId='foreign';
  if(kind==='source')credit.originalBookingId='other';
  if(kind==='conflicting-legacy')credit.usedBooking={...target('COMPLETED'),id:'other'};
  if(kind==='partial-attendance'){credit.bookingLink!.booking.people=2;credit.bookingLink!.booking.attendedPeople=1;}
  expect(steamMakeupProgress(source,1)?.state).toBeUndefined();
});
it('Steam never assigns mixed group credits to individual wallet sessions',()=>{
  const source=steam('COMPLETED');source.people=2;
  source.generatedCredits.push({...source.generatedCredits[0],id:'second',bookingLink:{storeId:'store',customerId:'person',booking:target('NO_SHOW')}});
  expect(steamMakeupProgress(source,2)?.state).toBeUndefined();
  source.generatedCredits[1].bookingLink!.booking.bookingStatus='COMPLETED';
  expect(steamMakeupProgress(source,1)?.state).toBeUndefined(); // split wallets cannot establish session identity
  expect(steamMakeupProgress(source,2)?.state).toBe('COMPLETED');
});
it('Steam accepts native legacy zero seconds, but withholds inconsistent use flags or invalid times',()=>{
 const source=steam('COMPLETED'),credit=source.generatedCredits[0];
 credit.bookingLink!.booking.slotTime='19:30:00';
 expect(steamMakeupProgress(source,1)?.state).toBe('COMPLETED');
 credit.bookingLink!.booking.slotTime='19:30:59';
 expect(steamMakeupProgress(source,1)).toBeUndefined();
 credit.bookingLink!.booking.slotTime='19:30';credit.isUsed=false;
 expect(steamMakeupProgress(source,1)).toBeUndefined();
});

const original={id:'source',customerId:'person',cardId:'paid',status:'NO_SHOW',absenceKind:null};
const child=(status='RESERVED'):{id:string;storeId:string;customerId:string;cardId:string;makeupForBookingId:string|null;status:string;absenceKind:string|null;session:{startsAt:Date;cancelledAt:Date|null}}=>({id:'child',storeId:'store',customerId:'person',cardId:'coupon',makeupForBookingId:'source',status,absenceKind:null,session:{startsAt:new Date('2026-07-14T11:30Z'),cancelledAt:null}});
const coupon=(prefix='no-show-makeup:')=>({id:'coupon',storeId:'store',requestKey:prefix+'source',closedAt:null as Date|null,members:[{customerId:'person'}]});
function txFixture(coupons=[coupon()],children=[child()]) {
  const cards=vi.fn().mockResolvedValue(coupons),bookings=vi.fn().mockResolvedValue(children);
  return {cards,bookings,tx:{coursePointCard:{findMany:cards},courseBooking:{findMany:bookings}} as unknown as Prisma.TransactionClient};
}
it.each(['no-show-makeup:','music-leave-makeup:','yjy-pilot-makeup:'])('course %s uses exact source identity for a separate coupon',async prefix=>{
  const f=txFixture([coupon(prefix)],[{...child('ATTENDED'),makeupForBookingId:null}]);
  const source=prefix==='no-show-makeup:'?original:{...original,status:'CANCELLED',absenceKind:'STUDENT_LEAVE'};
  expect((await readCourseProgressMakeups(f.tx,'store',[source])).get('source')).toMatchObject({state:'COMPLETED',records:[{date:'2026-07-14T11:30:00.000Z'}]});
  expect(f.cards).toHaveBeenCalledWith(expect.objectContaining({where:{storeId:'store',requestKey:{in:['no-show-makeup:source','music-leave-makeup:source','yjy-pilot-makeup:source']}}}));
  expect(f.bookings).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({storeId:'store',customerId:{in:['person']}})}));
});
it('course reads direct native linkage, cancellation, repeated leave/rebooking and attendance correction',async()=>{
  const f=txFixture([],[{...child(),cardId:'paid'}]);
  const read=async()=> (await readCourseProgressMakeups(f.tx,'store',[original])).get('source');
  expect(await read()).toMatchObject({state:'SCHEDULED'});
  f.bookings.mockResolvedValue([{...child('CANCELLED'),cardId:'paid',absenceKind:'STUDENT_LEAVE'}]);
  expect((await read())?.state).toBeUndefined();
  f.bookings.mockResolvedValue([{...child('CANCELLED'),cardId:'paid',absenceKind:'STUDENT_LEAVE'},{...child('ATTENDED'),id:'rebook',cardId:'paid'}]);
  expect(await read()).toMatchObject({state:'COMPLETED',records:[{status:'LEAVE'},{status:'COMPLETED'}]});
  f.bookings.mockResolvedValue([{...child(),cardId:'paid'}]);
  expect(await read()).toMatchObject({state:'SCHEDULED'});
});
it.each(['wrong-store','wrong-person','wrong-source','unlinked','duplicate','cancelled-session','no-show','expired-unused'])('course %s does not claim completed makeup',async kind=>{
  const c=child('ATTENDED');const coupons=[coupon()];let children=[c];
  if(kind==='wrong-store')c.storeId='foreign';
  if(kind==='wrong-person')c.customerId='foreign';
  if(kind==='wrong-source')c.makeupForBookingId='other';
  if(kind==='unlinked'){c.makeupForBookingId=null;c.cardId='unrelated';}
  if(kind==='duplicate')children.push({...c,id:'duplicate'});
  if(kind==='cancelled-session')c.session.cancelledAt=new Date();
  if(kind==='no-show')c.status='NO_SHOW';
  if(kind==='expired-unused')children=[];
  const f=txFixture(coupons,children);
  expect((await readCourseProgressMakeups(f.tx,'store',[original])).get('source')?.state).toBeUndefined();
});
it('course ignores ordinary attendance and leaves without a deducted grid source',async()=>{
  const f=txFixture();
  expect((await readCourseProgressMakeups(f.tx,'store',[{...original,status:'ATTENDED'}])).size).toBe(0);
  expect(f.cards).not.toHaveBeenCalled();expect(f.bookings).not.toHaveBeenCalled();
});
it.each([
 ['RESERVED',null,'SCHEDULED'],
 ['ATTENDED',null,'COMPLETED'],
 ['NO_SHOW',null,'NO_SHOW'],
 ['CANCELLED',null,'CANCELLED'],
 ['CANCELLED','STUDENT_LEAVE','LEAVE'],
] as const)('closed coupon keeps actual %s booking status',async(status,absenceKind,expected)=>{
 const closed={...coupon(),closedAt:new Date('2026-07-10')};
 const f=txFixture([closed],[{...child(status),makeupForBookingId:null,absenceKind}]);
 const result=(await readCourseProgressMakeups(f.tx,'store',[original])).get('source');
 expect(result?.records).toEqual([{id:'child',date:'2026-07-14T11:30:00.000Z',status:expected}]);
 expect(result?.state).toBe(['SCHEDULED','COMPLETED'].includes(expected)?expected:undefined);
});
it('closed coupon does not hide actual session cancellation',async()=>{
 const f=txFixture([{...coupon(),closedAt:new Date()}],[{...child(),session:{startsAt:new Date('2026-07-14T11:30Z'),cancelledAt:new Date()}}]);
 expect((await readCourseProgressMakeups(f.tx,'store',[original])).get('source')).toEqual({records:[{id:'child',date:'2026-07-14T11:30:00.000Z',status:'CANCELLED'}]});
});
