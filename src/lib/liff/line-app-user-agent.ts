/**
 * Whether the page runs inside the LINE app (LIFF or LINE's in-app browser),
 * decided from the user agent without loading the LIFF SDK. LINE adds
 * "Line/<version>"; Messenger, Facebook, Instagram, Chrome and Safari do not.
 */
export function isLineAppUserAgent(
  userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
  return /\bLine\/\d/i.test(userAgent);
}
