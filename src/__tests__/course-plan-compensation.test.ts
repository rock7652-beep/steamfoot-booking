import {expect,it} from 'vitest';
import {capturedTeacherFee} from '@/server/services/course-captured-teacher-fee';
import {coursePlanCompensation,validatePlanCompensation} from '@/lib/course-plan-compensation';
import {courseChargeSettings,qualifiedCourseChargeSettings,cardChargeSettings,courseChargeAllowsProvider} from '@/lib/course-charge-settings';
const seat={id:'s',customerName:'合成學員',status:'ATTENDED',bookingKind:'CARD',absenceKind:null,originalUnitPrice:800,sportsCharge:800,planId:'A1'};
const snapshot=(version:number,rules:Record<string,unknown>,durationMinutes=50)=>({revision:1,rule:{mode:'SHARE',value:60,calculationVersion:version,planRules:rules,durationMinutes}});
it.each([2,3])('independent per-plan rates in calculation version %s',version=>{
 const capture=snapshot(version,{A1:{mode:'SHARE',value:60},A2:{mode:'SHARE',value:70}});
 expect(capturedTeacherFee(capture,[seat]).amount).toBe(480);
 expect(capturedTeacherFee(capture,[{...seat,planId:'A2'}]).amount).toBe(560);
 expect(capturedTeacherFee(capture,[seat,{...seat,id:'b',planId:'A2'}]).amount).toBe(1040);
});
it.each([2,3])('fixed fees are once per event at any duration/headcount, v%s',version=>{
 for(const minutes of [50,90,120,180])for(const count of [1,6])expect(capturedTeacherFee(snapshot(version,{A1:{mode:'CLASS',value:600}},minutes),Array.from({length:count},(_,i)=>({...seat,id:String(i)}))).amount).toBe(600);
 expect(capturedTeacherFee(snapshot(version,{A1:{mode:'CLASS',value:0}}),[seat]).amount).toBe(0);
});
it.each([2,3])('does not silently sum conflicting fixed fees or mix fixed/share, v%s',version=>{
 for(const second of [{mode:'CLASS',value:900},{mode:'SHARE',value:60}])expect(capturedTeacherFee(snapshot(version,{A1:{mode:'CLASS',value:600},A2:second}),[seat,{...seat,id:'b',planId:'A2'}])).toMatchObject({amount:null,issue:expect.stringContaining('請核對')});
 expect(capturedTeacherFee(snapshot(version,{A1:{mode:'CLASS',value:600},A2:{mode:'CLASS',value:600}}),[seat,{...seat,id:'b',planId:'A2'}]).amount).toBe(600);
});
it('allows only the agreed two modes for new agreements',()=>{
 expect(coursePlanCompensation.safeParse({mode:'HOUR',value:600}).success).toBe(false);
 expect(coursePlanCompensation.safeParse({mode:'CLASS',value:600.5}).success).toBe(false);
 expect(coursePlanCompensation.safeParse({mode:'SHARE',value:100.01}).success).toBe(false);
});
it('new fees need no provider roster while existing sold-plan rosters stay unchanged',()=>{
 const base={kind:'plan' as const,durationMinutes:50,trialPrice:null,trialDuration:null,providerScope:'QUALIFIED' as const,providerIds:[]};
 expect(courseChargeSettings.parse(base)).toMatchObject({providerIds:[]});
 expect(courseChargeAllowsProvider(base,'new-qualified-teacher')).toBe(true);
 const old={...base,providerScope:undefined,providerIds:['old-teacher']};
 expect(qualifiedCourseChargeSettings(old)).toMatchObject({providerIds:[],providerScope:'QUALIFIED'});
 expect(cardChargeSettings({chargeSettingsSnapshot:old,plan:{chargeSettings:base}})).toEqual(old);
 expect(courseChargeSettings.safeParse({...base,providerScope:undefined}).success).toBe(false);
});

it('retains historical hourly agreements without allowing new or changed hourly fees',()=>{
 const old={mode:'HOUR',value:800};expect(validatePlanCompensation(old,old)).toEqual(old);
 expect(()=>validatePlanCompensation(old,null)).toThrow();expect(()=>validatePlanCompensation({...old,value:900},old)).toThrow();
 expect(capturedTeacherFee(snapshot(3,{A1:old},90),[seat]).amount).toBe(1200);
});

const trialSeat={...seat,id:'trial',bookingKind:'TRIAL',planId:null,sportsCharge:null};
const hourlySnapshot=(planRule:unknown,minutes=60)=>{
 const capture=snapshot(3,{A1:planRule},minutes);
 return {...capture,rule:{...capture.rule,mode:'HOUR',value:700}};
};

it.each([[90,1,1050],[60,4,700]])('counts a mixed hourly class once (%s minutes, %s plan seats)',(minutes,count,amount)=>{
 const planSeats=Array.from({length:count},(_,i)=>({...seat,id:`plan-${i}`}));
 expect(capturedTeacherFee(hourlySnapshot({mode:'HOUR',value:700},minutes),[trialSeat,...planSeats])).toMatchObject({amount,issue:null});
});

it('still flags pending attendance and missing or incompatible plan rules in a mixed hourly class',()=>{
 const capture=hourlySnapshot({mode:'HOUR',value:700});
 expect(capturedTeacherFee(capture,[seat,{...trialSeat,status:'RESERVED'}])).toMatchObject({amount:null,issue:'尚有學員待點名'});
 expect(capturedTeacherFee(capture,[trialSeat,{...seat,planId:'unknown'}])).toMatchObject({amount:null,issue:'收費方案計酬待核對'});
 for(const rule of [{mode:'HOUR',value:800},{mode:'SHARE',value:60}]){
  expect(capturedTeacherFee(hourlySnapshot(rule),[trialSeat,seat])).toMatchObject({amount:null,issue:expect.stringContaining('請核對')});
 }
});
