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
    keywords: "維運中心 系統狀態 監控中斷 排程未按時執行 異常 待店長處理 LINE 額度 修復中 觀察中 自行恢復 復發 人工結案 確認結案 排程執行失敗 部分完成 略過 失敗階段 沒有留下失敗原因 讀取資料 發送通知 核對應收 伺服器作業超過效能警戒線 慢速操作 效能警示 3 秒 10 秒",
    steps: [
      "以總部管理員（ADMIN）身分回到總部視角，不在店舖查看模式。先看頁首摘要和最後檢查時間；若暫時無法讀取，稍後重新整理。",
      "點「待處理」篩選，再點一次可回到未結案清單。標示「待店長處理」的門市 LINE 額度問題，請該店店長核對。",
      "點開事件，核對門市、時間及次數。看「原因」是否已確認，再依「處理方式」和「結案條件」查證原問題。只查看時按「關閉」。",
      "只有待處理事件可人工結案。具操作紀錄讀取權限且查核完成後，按「已查核，結案」再按「確認結案」；證據不足就按「取消」。若事件已更新，重新整理再核對。"
    ],
    important: "結案只記錄查核結果，不重送訊息、不重做原操作。其他門市或其他作業成功，不能證明這一筆已解決。",
    details: [
      "看到「伺服器作業超過效能警戒線」，先記下作業和時間，核對原操作結果，不要重送。正式站列管的互動操作達 3 秒就可能記錄；LINE 健康檢查與蒸足完成服務後的背景通知才是 10 秒。即使說明寫「10 秒以上」，也不能據此推算每次耗時。",
      "同一作業每 15 分鐘只計一筆，次數不等於受影響人數。請維運核對同一情境的耗時與請求數，確認資料能完整顯示後再判斷是否結案。",
      "排程未按時執行，先請維運核對排程時間。若是執行失敗，展開「原因」看最近一次完成、略過幾筆，再看哪個階段失敗，例如「讀取資料」或「發送通知」。部分完成不代表全部失敗，略過也不等於失敗。",
      "看到「這次執行沒有留下失敗原因」，請記下排程名稱和時間交維運查核，不要猜原因或重跑整批。若唯一原因是 LINE 每月額度用完，請查門市的額度事件，不另列排程失敗。",
      "「修復中」和「觀察中」先等系統核對。原失敗項目重試完成算系統修復；依同一作業成功判定自行恢復時，需兩次成功相隔至少一小時，且後一次距異常滿 24 小時。",
      "近 7 天與近 30 天分開列出系統修復、自行恢復和人工結案。同樣問題再發生會重開；看到多次復發，請核對本次證據。"
    ],
    success: "點「已結案」可查結案方式；人工查核完成的事件顯示「人工確認結案」。",
    sources: [
      "src/app/(dashboard)/dashboard/system-status/page.tsx",
      "src/app/(dashboard)/dashboard/system-status/ops-panel.tsx",
      "src/lib/ops-run.ts",
      "src/server/services/ops-heartbeat.ts",
      "src/lib/ops-incident.ts", "src/lib/ops-playbook.ts", "src/server/services/performance-incident.ts",
      "src/server/actions/ops-incident.ts", "src/server/services/ops-incident.ts",
      "prisma/migrations/20261229090000_ops_incident_proof/migration.sql"
    ]
  }
];
