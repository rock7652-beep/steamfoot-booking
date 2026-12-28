// Operational labels only. A connection failure never authorizes a write replay.
export function calendarIncident(message:string) {
  if (message.includes("Timed out fetching a new connection from the connection pool")) return "POOL_WAIT";
  if (message.includes("Transaction API error: Transaction already closed") && message.includes("expired transaction")) return "TX_EXPIRED";
  if (message.includes("Transaction API error: Transaction not found")) return "TX_LOST";
  if (message.includes("運動固定課資料庫版本或權限尚未就緒")) return "READINESS_CHECK";
  return undefined;
}
