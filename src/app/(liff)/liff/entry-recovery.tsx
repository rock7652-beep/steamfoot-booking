import { liffMessages } from "@/lib/liff/messages";
import styles from "./entry-recovery.module.css";

// No session data and no automatic redirect or replay. A document-relative
// link keeps the current store and LIFF state without serializing them here.
export function EntryRecovery() {
  return (
    <div className={`${styles.retry} text-center text-sm text-earth-700`}>
      <p>{liffMessages.shell.slowEntry}</p>
      <a href="" className="mt-2 inline-flex min-h-11 items-center rounded-lg border border-earth-300 px-4 font-medium">
        {liffMessages.shell.reloadEntry}
      </a>
    </div>
  );
}
