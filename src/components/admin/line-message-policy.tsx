import {formatTWDateTime} from '@/lib/date-utils';

/**
 * Delivery status shared by every module; no settings live here.
 * Preview environments already show a page-level notice, so nothing is repeated.
 * The add-friend welcome (never sent) and the binding success/failure reply (fixed, required)
 * are not store decisions and are not listed; the binding flow itself is unchanged.
 */
export function LineMessagePolicy({preview,paused,resumeAt}:{preview:boolean;paused:boolean;resumeAt:string|null}){
 if(preview)return null;
 return <p role="status" aria-label="LINE 訊息發送狀態" className="min-w-0 rounded-xl border border-earth-200 bg-white px-4 py-3 text-sm text-earth-700">{paused?resumeAt?`LINE 通知預計於 ${formatTWDateTime(new Date(resumeAt))} 恢復。`:'LINE 通知目前暫停。':'LINE 通知依本店已開啟的項目發送；不補發停發期間的舊訊息。'}</p>;
}

/** Connected settings rows; the existing authorized controls keep their behavior. */
export const lineMessageListClass='min-w-0 divide-y divide-earth-100';
