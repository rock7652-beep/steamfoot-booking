"use server";

/** Does nothing. Next sends a page's Server Actions one at a time, so awaiting this one
 * proves that every save started earlier on the page has already finished. */
export async function settlePageActions(): Promise<void> {}
