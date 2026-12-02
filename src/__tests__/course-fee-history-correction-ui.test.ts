// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({preview:vi.fn(),apply:vi.fn(),refresh:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:m.refresh})}));
vi.mock('@/components/admin/modal-panel',()=>({ModalPanel:({open,children}:{open:boolean;children:React.ReactNode})=>open?children:null}));
vi.mock('@/server/actions/course-fee-history-correction',()=>({previewCourseFeeCorrection:m.preview,applyCourseFeeCorrection:m.apply}));
import {CourseFeeHistoryCorrection} from '@/components/admin/course-fee-history-correction';
let host:HTMLDivElement,root:Root;
const preview={fingerprint:'a'.repeat(64),sessions:2,months:['2026-11'],before:600,after:720,difference:120,paid:650,balance:70};
beforeEach(()=>{vi.resetAllMocks();Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});host=document.createElement('div');document.body.append(host);root=createRoot(host);m.preview.mockResolvedValue({success:true,preview});m.apply.mockResolvedValue({success:true,preview});});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
const button=(s:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===s)!;
async function render(){await act(async()=>root.render(createElement(CourseFeeHistoryCorrection,{storeId:'store',staffId:'teacher',name:'測試老師',music:true,templates:[{id:'item',name:'鋼琴'}]})));}
async function change(n:HTMLInputElement|HTMLTextAreaElement,value:string){const p=n.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;await act(async()=>{Object.getOwnPropertyDescriptor(p,'value')!.set!.call(n,value);n.dispatchEvent(new Event('input',{bubbles:true}));});}
async function open(){await render();await act(async()=>button('更正過去資料').click());await change(host.querySelector('input[type="number"]')!,'60');await change(host.querySelector('textarea')!,'原比例登錯');}
it('keeps date and correction inputs out of the ordinary interface until explicitly opened',async()=>{await render();expect(host.querySelector('input')).toBeNull();expect(button('更正過去資料')).toBeDefined();});
it('shows the financial impact before enabling the explicit correction',async()=>{await open();expect(button('確認更正')).toBeUndefined();await act(async()=>button('查看影響').click());expect(host.textContent).toContain('NT$ 720');expect(host.textContent).toContain('已付金額（保留）');expect(m.apply).not.toHaveBeenCalled();await act(async()=>button('確認更正').click());expect(m.apply).toHaveBeenCalledWith(expect.objectContaining({staffId:'teacher',expectedStoreId:'store',rule:{mode:'SHARE',value:60},expectedFingerprint:preview.fingerprint}));expect(m.refresh).toHaveBeenCalledOnce();});
it('reuses the immutable intent when the response is lost',async()=>{m.apply.mockRejectedValueOnce(Error('network'));await open();await act(async()=>button('查看影響').click());await act(async()=>button('確認更正').click());expect(button('返回修改').disabled).toBe(true);await act(async()=>button('重試確認更正').click());expect(m.apply.mock.calls[1][0]).toEqual(m.apply.mock.calls[0][0]);});
it('keeps the draft and requires a fresh preview after a conflict',async()=>{m.apply.mockResolvedValueOnce({success:false,error:'課次已有更新'});await open();await act(async()=>button('查看影響').click());await act(async()=>button('確認更正').click());expect(host.querySelector<HTMLInputElement>('input[type="number"]')!.value).toBe('60');expect(host.querySelector('textarea')!.value).toBe('原比例登錯');expect(button('確認更正')).toBeUndefined();});
