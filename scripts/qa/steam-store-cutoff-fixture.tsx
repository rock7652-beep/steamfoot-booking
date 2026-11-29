// Actual components; synthetic transport only. No production data or notifications.
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { SteamBookingCutoffRow } from "../../src/components/settings/steam-booking-cutoff-row";
import { SlotPicker } from "../../src/components/liff/booking-picker/slot-picker";
import { useSteamBookingCutoff } from "../../src/hooks/use-steam-booking-cutoff";
function CustomerPicker() {
  const [slots] = useState([{startTime:"10:00",capacity:4,bookedCount:1,available:3,isEnabled:true,isPast:false,bookingTimeLeftMs:1500},{startTime:"11:00",capacity:4,bookedCount:0,available:4,isEnabled:true,isPast:false,bookingTimeLeftMs:60_000}]);
  const [selected,setSelected]=useState<string|null>(null);
  const [notice,setNotice]=useState("");
  const closed=useSteamBookingCutoff(slots,selected,()=>{setSelected(null);setNotice("此時段已截止預約，請選擇其他時段。");});
  return <main className="mx-auto max-w-lg p-4"><h1 className="mb-4 text-xl">選擇預約時段</h1><SlotPicker date="2026-11-29" slots={slots} selectedSlot={selected} onSelectSlot={slot=>{setSelected(slot);setNotice("");}} disabled={false} loading={false} isBookingClosed={closed} labels={{loadingText:"載入中…",emptyText:"無時段",pastLabel:"已過",fullLabel:"額滿"}}/>{notice&&<p role="status" className="mt-3 text-sm">{notice}</p>}<button className="mt-4 min-h-11 rounded-lg bg-primary-600 px-4 text-white disabled:opacity-50" disabled={!selected}>確認預約</button></main>;
}
function App(){const[store,setStore]=useState("a");return location.hash==="#customer"?<CustomerPicker/>:<main className="mx-auto max-w-5xl p-5"><h1 className="mb-4 text-xl">設定 → 營業與預約</h1><nav className="mb-4 flex gap-3"><button className="min-h-11 rounded border px-4" onClick={()=>setStore("a")}>驗收店 A</button><button className="min-h-11 rounded border px-4" onClick={()=>setStore("b")}>驗收店 B</button></nav><p className="mb-3">目前門市：{store.toUpperCase()}</p><SteamBookingCutoffRow key={store} storeId={store} initialMinutes={30} canEdit/></main>;}
createRoot(document.getElementById("root")!).render(<App/>);
