// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {LessonProgressGrid} from '@/components/admin/lesson-progress-grid';
import {PlanUsageGrid} from '@/components/admin/plan-usage-grid';
it('updates the selected original-date detail when makeup is completed, corrected or cancelled',async()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const date='2026-07-07T02:00:00Z';
 const render=async(state?:'COMPLETED'|'SCHEDULED',status:'COMPLETED'|'SCHEDULED'|'CANCELLED'='SCHEDULED')=>act(async()=>root.render(createElement(PlanUsageGrid,{noShowLabel:'未到',progress:{available:true,total:8,completed:[{id:'original',date,usageKind:'NO_SHOW',makeup:{state,records:[{id:'makeup',date:'2026-07-14T11:30:00Z',status}]}}],voided:[]}})));
 try{
  await render('SCHEDULED');expect(host.querySelector('button')?.textContent).toBe('07/07已排補');
  await act(async()=>host.querySelector('button')!.click());expect(host.querySelector('[role="status"]')?.textContent).toContain('原預約 2026-07-07');
  await render('COMPLETED','COMPLETED');expect(host.querySelector('button')?.className).toContain('bg-green-50');expect(host.querySelector('[role="status"]')?.textContent).toContain('已補課');
  await render(undefined,'CANCELLED');expect(host.querySelector('button')?.textContent).toBe('07/07未到');expect(host.querySelector('[role="status"]')?.textContent).toContain('已取消');
  expect(host.querySelectorAll('[data-lesson-slot]')).toHaveLength(8);
 }finally{await act(async()=>root.unmount());host.remove();}
});
it('shows void dates as labeled gray slots without counting them as attended, and returns the slot to blank after correction',async()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});const host=document.createElement('div');document.body.append(host);const root=createRoot(host),select=vi.fn();
 const completed=[{id:'lesson',date:'2026-11-03T02:00:00Z'}],voided=[{id:'void',date:'2026-11-10T16:00:00Z'}];
 try{
  await act(async()=>root.render(createElement(LessonProgressGrid,{total:8,completed,voided,onSelect:select,compact:true})));
  expect(host.querySelectorAll('[data-lesson-slot]')).toHaveLength(8);expect(host.querySelectorAll('[data-completed="true"]')).toHaveLength(1);expect(host.querySelectorAll('[data-voided="true"]')).toHaveLength(1);
  const slot=host.querySelector('[data-voided="true"]')!;expect(slot.textContent).toBe('註銷11/11');expect(slot.getAttribute('aria-label')).toContain('註銷日期：2026-11-11');expect(slot.querySelector('button')).toBeNull();expect(host.textContent).toContain('已上 1／8 堂');
  await act(async()=>root.render(createElement(LessonProgressGrid,{total:8,completed,voided:[],onSelect:select,compact:true})));
  expect(host.querySelectorAll('[data-voided="true"]')).toHaveLength(0);expect([...host.querySelectorAll('[data-lesson-slot]')].filter(row=>!row.textContent)).toHaveLength(7);
 }finally{await act(async()=>root.unmount());host.remove();}
});

it('shows one cell per used event, with absence labels, and clears a corrected absence',async()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});const host=document.createElement('div');document.body.append(host);const root=createRoot(host),select=vi.fn();
 const date='2026-11-03T02:00:00Z';
 const completed=[{id:'used',date},{id:'absent',date,usageKind:'NO_SHOW' as const},{id:'leave',date,usageKind:'LEAVE' as const}];
 try{
  await act(async()=>root.render(createElement(LessonProgressGrid,{total:10,completed,onSelect:select,compact:true,showSummary:false,noShowLabel:'曠課'})));
  expect(host.querySelectorAll('time')).toHaveLength(3);expect(host.querySelector('[data-usage-kind="NO_SHOW"]')?.textContent).toBe('11/03曠課');expect(host.querySelector('[data-usage-kind="LEAVE"]')?.getAttribute('aria-label')).toContain('請假');
  expect([...host.querySelectorAll('[data-lesson-slot]')].filter(row=>!row.textContent)).toHaveLength(7);
  await act(async()=>host.querySelector<HTMLButtonElement>('[data-usage-kind="NO_SHOW"] button')!.click());expect(select).toHaveBeenCalledWith(expect.objectContaining({id:'absent',usageKind:'NO_SHOW'}));
  await act(async()=>root.render(createElement(LessonProgressGrid,{total:10,completed:[completed[0]],showSummary:false,noShowLabel:'未出席'})));
  expect(host.querySelector('[data-usage-kind]')).toBeNull();expect(host.querySelectorAll('time')).toHaveLength(1);
 }finally{await act(async()=>root.unmount());host.remove();}
});
