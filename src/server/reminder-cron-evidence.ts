export function courseStoreFailuresOf(summary: unknown): number {
  if (!summary || typeof summary !== "object") return 0;
  const course = (summary as { courseReminders?: unknown }).courseReminders;
  if (!course || typeof course !== "object") return 0;
  const failed = (course as { failedStores?: unknown }).failedStores;
  return typeof failed === "number" && failed > 0 ? failed : 0;
}
