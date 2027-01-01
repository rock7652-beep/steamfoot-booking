// Synthetic data only; server actions are replaced by the browser harness.
import { createRoot } from 'react-dom/client';
import { Toaster } from 'sonner';
import { TransactionRowActions } from '../../src/app/(dashboard)/dashboard/transactions/_components/TransactionRowActions';
import { PanelReadProvider } from '../../src/components/operations/panel-read-cache';
import { RightSheetHost } from "../../src/components/admin/right-sheet-host";
import { DataTable } from '../../src/components/desktop/data-table';
import { OperationsFrame } from '../../src/components/operations/workspace-frame';
const rows=[{id:'synthetic-original',name:'合成測試顧客',amount:5990},{id:'synthetic-other',name:'第二筆',amount:300}];
const containingBlock=new URLSearchParams(location.search).has("containingBlock");
const workspace=<OperationsFrame tabs={<p>營收明細</p>}><section data-ledger-clip style={containingBlock?{transform:"translateZ(0)"}:undefined} className="overflow-hidden rounded-xl border bg-white"><header className="p-4">交易工作台</header><DataTable rows={rows} rowKey={r=>r.id} columns={[
 {key:'name',header:'顧客',accessor:r=>r.name},
 {key:'amount',header:'金額',accessor:r=>'NT$ '+r.amount},
 {key:'action',header:'處理',accessor:r=><TransactionRowActions transactionId={r.id} staffOptions={[]} canVoid canEdit canRefund/>}
]}/></section></OperationsFrame>;
const legacy=new URLSearchParams(location.search).has('legacy');
createRoot(document.getElementById('root')!).render(<PanelReadProvider><main data-dashboard-content className="p-4 lg:ml-48"><h1>取消後補登收費・合成操作預覽</h1>{legacy?workspace:<RightSheetHost>{workspace}</RightSheetHost>}</main><Toaster/></PanelReadProvider>);
