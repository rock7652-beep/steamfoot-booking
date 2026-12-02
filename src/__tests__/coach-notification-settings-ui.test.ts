// @vitest-environment jsdom
import { act,createElement as el } from 'react';
import { createRoot,type Root } from 'react-dom/client';
import { beforeEach,afterEach,it,expect,vi } from 'vitest';
const m=vi.hoisted(()=>({save:vi.fn(),success:vi.fn(),error:vi.fn()}));
vi.mock('@/server/actions/course-coach-notifications',()=>({setCoachNotification:m.save}));
vi.mock('sonner',()=>({toast:{success:m.success,error:m.error}}));
import {CoachNotificationSettings} from '@/app/(dashboard)/dashboard/courses/reminders/coach-notification-settings';
let host:HTMLDivElement,root:Root;
beforeEach(async()=>{vi.resetAllMocks();Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});host=document.createElement('div');document.body.append(host);root=createRoot(host);await act(async()=>root.render(el(CoachNotificationSettings,{initial:{DIGEST:false,CHANGE:false,TRIAL:false},teachers:[],logs:[]})));});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
it('shows fixed-content coach notices as switch rows only (no preview to open)',async()=>{
 expect(host.querySelectorAll('details[data-reminder-row]')).toHaveLength(0);
 expect(host.querySelectorAll('[data-reminder-row]')).toHaveLength(3);
 expect(host.textContent).not.toContain('預覽');
 expect(m.save).not.toHaveBeenCalled();
});
it('uses accessible shared switches and retains off state on a failed save',async()=>{
 const switches=host.querySelectorAll<HTMLInputElement>('[role="switch"]');expect(switches).toHaveLength(3);expect(switches[0].className).toContain('appearance-none');m.save.mockResolvedValue({success:false,error:'儲存失敗'});
 await act(async()=>switches[0].click());expect(switches[0].checked).toBe(false);expect(m.error).toHaveBeenCalledWith('儲存失敗');
});
