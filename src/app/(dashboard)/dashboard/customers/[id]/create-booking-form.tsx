"use client";
import { useSettingsPanelGuard } from "@/components/admin/settings-panel-context";

import { useState, useCallback, useEffect, useActionState, useRef } from "react";
import { createBooking } from "@/server/actions/booking";
import { fetchDaySlots } from "@/server/actions/slots";
import { toast } from "sonner";
import { toLocalDateStr } from "@/lib/date-utils";
import type { SlotAvailability } from "@/types";
import { useBookingRequestKey } from "@/hooks/use-booking-request-key";
import { SteamfootBookingCalendar } from "@/components/steamfoot-booking-calendar";

interface ActiveWallet {
  id: string;
  planName: string;
  remainingSessions: number;
  /** YYYY-MM-DD；null = 無期限 */
  expiryDate: string | null;
}

interface Props {
  customerId: string;
  days: string[];
  activeWallets: ActiveWallet[];
  simplified?: boolean;
  onSuccess?: () => void;
}

type BookingType = "FIRST_TRIAL" | "SINGLE" | "PACKAGE_SESSION";

export function CreateBookingForm({ customerId, days, activeWallets, simplified = false, onSuccess }: Props) {
  const [dirty, setDirty] = useState(false);
  const requestKey = useBookingRequestKey();
  const [selectedDate, setSelectedDate] = useState(days[0] ?? toLocalDateStr());
  const [calendarRefresh, setCalendarRefresh] = useState(0);
  const slotRequest = useRef(0);
  const [slots, setSlots] = useState<SlotAvailability[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(days.length > 0);
  // 防呆：有可用 wallet → bookingType 預設 PACKAGE_SESSION + 自動選 FEFO 首張
  const [bookingType, setBookingType] = useState<BookingType>(activeWallets.length > 0 ? "PACKAGE_SESSION" : "FIRST_TRIAL");
  const [walletId, setWalletId] = useState<string>(activeWallets[0]?.id ?? "");

  const loadSlots = useCallback(async (date: string) => {
    const request = ++slotRequest.current;
    setLoadingSlots(true);
    try {
      const result = await fetchDaySlots(date, undefined, { allowPast: true });
      if (request !== slotRequest.current) return;
      setSlots(result.slots);
    } catch {
      if (request === slotRequest.current) setSlots([]);
    } finally {
      if (request === slotRequest.current) setLoadingSlots(false);
    }
  }, []);

  useEffect(() => {
    if (selectedDate) void loadSlots(selectedDate);
  }, [selectedDate, loadSlots]);

  // Authorized back-office lookup retains real capacity for past slots.
  const availableSlots = slots.filter((s) => s.available > 0);

  const [state, action, pending] = useActionState(
    async (_prev: { error: string | null; success: boolean }, formData: FormData) => {
      const bookingDate = formData.get("bookingDate") as string;
      const slotTime = formData.get("slotTime") as string;
      const bookingType = formData.get("bookingType") as "FIRST_TRIAL" | "SINGLE" | "PACKAGE_SESSION";
      const customerPlanWalletId = formData.get("customerPlanWalletId") as string | null;
      const people = Number(formData.get("people")) || 1;

      const result = await createBooking({
        customerId,
        bookingDate,
        slotTime,
        bookingType,
        customerPlanWalletId: customerPlanWalletId || undefined,
        people,
      }, { requestKey: requestKey.current(), source: "customer-detail" });
      if (result.success) {
        setDirty(false);
        requestKey.complete();
        window.dispatchEvent(new Event("booking:created"));
        onSuccess?.();
        toast.success("預約已建立");
        setCalendarRefresh((count) => count + 1);
        // 重新載入時段（反映新預約）
        loadSlots(bookingDate);
        return { error: null, success: true };
      }
      requestKey.handleError(result.error);
      toast.error(result.error ?? "建立預約失敗");
      return { error: result.error ?? "發生錯誤", success: false };
    },
    { error: null, success: false }
  );

  useSettingsPanelGuard(dirty, pending);

  return (
    <form onChange={() => setDirty(true)} action={action} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {state.success && (
        <div className="col-span-4 rounded bg-green-50 px-3 py-2 text-sm text-green-700">
          預約建立成功！
        </div>
      )}
      {state.error && (
        <div className="col-span-4 rounded bg-red-50 px-3 py-2 text-sm text-red-600">
          {state.error}
        </div>
      )}

      <div className={simplified ? "col-span-2 min-w-0 sm:col-span-4" : undefined}>
        <label className="block text-xs text-earth-500">日期</label>
        {simplified ? (
          <SteamfootBookingCalendar allowPast days={days.length ? days : [toLocalDateStr()]} value={selectedDate} customerId={customerId}
            disabled={pending} refreshKey={calendarRefresh}
            onChange={(date) => { if (date !== selectedDate) { setDirty(true); setLoadingSlots(true); setSelectedDate(date); } }} />
        ) : (
          <input
            name="bookingDate"
            type="date"
            required
            max={days[days.length - 1] ?? toLocalDateStr()}
            value={selectedDate}
            onChange={(e) => {setDirty(true);setSelectedDate(e.target.value);}}
            className="mt-1 min-h-11 w-full rounded border border-earth-300 px-2 py-1 text-sm"
          />
        )}
      </div>

      <div>
        <label className="block text-xs text-earth-500">時段</label>
        {loadingSlots ? (
          <p className="mt-1 py-1 text-xs text-earth-400">載入中...</p>
        ) : availableSlots.length === 0 ? (
          <p className="mt-1 py-1 text-xs text-amber-600">
            {slots.length === 0 ? "公休日" : "無可用時段"}
          </p>
        ) : (
          <select name="slotTime" required className="mt-1 w-full rounded border border-earth-300 px-2 py-1 text-sm">
            {availableSlots.map((s) => (
              <option key={s.startTime} value={s.startTime}>
                {s.startTime}（剩 {s.available} 位）
              </option>
            ))}
          </select>
        )}
      </div>

      <div>
        <label className="block text-xs text-earth-500">類型</label>
        <select
          name="bookingType"
          required
          value={bookingType}
          onChange={(e) => setBookingType(e.target.value as BookingType)}
          className="mt-1 w-full rounded border border-earth-300 px-2 py-1 text-sm"
        >
          <option value="PACKAGE_SESSION" disabled={activeWallets.length === 0}>課程堂數</option>
          <option value="FIRST_TRIAL">體驗</option>
          <option value="SINGLE">單次付費，不扣堂</option>
        </select>
      </div>

      <div>
        <label className="block text-xs text-earth-500">人數</label>
        <select name="people" defaultValue="1" className="mt-1 w-full rounded border border-earth-300 px-2 py-1 text-sm">
          <option value="1">1 人</option>
          <option value="2">2 人</option>
          <option value="3">3 人</option>
          <option value="4">4 人</option>
        </select>
      </div>

      {activeWallets.length > 0 && bookingType === "PACKAGE_SESSION" && (
        <div className={simplified ? "col-span-2 min-w-0 sm:col-span-4" : undefined}>
          <label className="block text-xs text-earth-500">使用課程</label>
          <select
            name="customerPlanWalletId"
            value={walletId}
            onChange={(e) => setWalletId(e.target.value)}
            className="mt-1 w-full rounded border border-earth-300 px-2 py-1 text-sm"
          >
            {activeWallets.map((w) => (
              <option key={w.id} value={w.id}>
                {w.planName}（{simplified ? "可再預約" : "剩"} {w.remainingSessions} 堂{w.expiryDate ? `・到 ${w.expiryDate}` : "・無期限"}）
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-earth-500">
            已自動選最快到期的方案；如需手動指定可改下拉。
          </p>
        </div>
      )}

      {activeWallets.length > 0 && bookingType === "SINGLE" && (
        <div className="col-span-2 sm:col-span-4">
          <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
            本次不會扣顧客方案，請確認是否另外收費。
          </p>
        </div>
      )}

      <div className="col-span-2 flex items-end sm:col-span-4">
        <button
          type="submit"
          disabled={pending || availableSlots.length === 0}
          className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
        >
          {pending ? "建立中…" : "建立預約"}
        </button>
      </div>
    </form>
  );
}
