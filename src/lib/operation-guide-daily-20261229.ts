import type { OperationGuide } from "./operation-guide-types";

export const dailyOperationGuides20261229: OperationGuide[] = [
  {
    id: "OPS-HQ01", category: "settings", publicHelp: false,
    modules: ["steamfoot", "course", "beauty"], permission: "audit.read", feature: null,
    kind: "troubleshooting", verification: "source-reviewed",
    title: "總部怎麼看營運健康中心？哪些異常需要我處理？",
    summary: "先看最後檢查時間，再從「待處理」分辨門市要處理的事與總部要查核的事。",
    answer: "「目前不需要你處理」仍可能有事件在修復或觀察。若顯示監控中斷，先請維運人員核對排程，不能把空清單當成正常。",
    path: "總部後台 → 營運健康中心",
    keywords: "維運中心 系統狀態 監控中斷 排程未按時執行 異常 待店長處理 LINE 額度 修復中 觀察中 自行恢復 復發 人工結案 確認結案",
    steps: [
      "以總部管理員（ADMIN）身分回到總部視角，不在店舖查看模式。先看頁首摘要和最後檢查時間；若暫時無法讀取，稍後重新整理。",
      "點「待處理」篩選，再點一次可回到未結案清單。標示「待店長處理」的門市 LINE 額度問題，請該店店長核對。",
      "點開事件，核對門市、時間及次數。看「原因」是否已確認，再依「處理方式」和「結案條件」查證原問題。只查看時按「關閉」。",
      "只有待處理事件可人工結案。具操作紀錄讀取權限且查核完成後，按「已查核，結案」再按「確認結案」；證據不足就按「取消」。若事件已更新，重新整理再核對。"
    ],
    important: "結案只記錄查核結果，不重送訊息、不重做原操作。其他門市或其他作業成功，不能證明這一筆已解決。",
    details: [
      "「修復中」和「觀察中」先等系統核對。原失敗項目重試完成算系統修復；依同一作業成功判定自行恢復時，需兩次成功相隔至少一小時，且後一次距異常滿 24 小時。",
      "近 7 天與近 30 天分開列出系統修復、自行恢復和人工結案。同樣問題再發生會重開；看到多次復發，請核對本次證據。"
    ],
    success: "點「已結案」可查結案方式；人工查核完成的事件顯示「人工確認結案」。",
    sources: [
      "src/app/(dashboard)/dashboard/system-status/page.tsx",
      "src/app/(dashboard)/dashboard/system-status/ops-panel.tsx",
      "src/lib/ops-incident.ts", "src/lib/ops-playbook.ts",
      "src/server/actions/ops-incident.ts", "src/server/services/ops-incident.ts",
      "prisma/migrations/20261229090000_ops_incident_proof/migration.sql"
    ]
  }
];
