import { IoAlertCircle, IoCheckmarkCircle, IoClose, IoInformationCircle } from "react-icons/io5";
import { useState } from "react";

import { Toast } from "../../../hooks/useToasts";
import { colors } from "../../theme/colors";
import styles from "./Toasts.module.css";

type Props = {
  toasts: Toast[];
  themeColor: string;
  onDismiss: (id: number) => void;
  mini?: boolean;
};

function UndoButton({ undo, dismiss }: { undo: NonNullable<Toast["undo"]>; dismiss: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    if (Date.now() >= undo.expiresAt) {
      dismiss();
      return;
    }
    setBusy(true);
    try {
      if (await undo.run()) dismiss();
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className={styles.undo} type="button" disabled={busy} onClick={run}>
      Undo
    </button>
  );
}

export function Toasts({ toasts, themeColor, onDismiss, mini }: Props) {
  if (toasts.length === 0) return null;

  return (
    <div className={mini ? `${styles.container} ${styles.mini}` : styles.container}>
      {toasts.map((toast) => {
        const accent = toast.level === "error" ? colors.danger : themeColor;
        const Icon =
          toast.level === "error"
            ? IoAlertCircle
            : toast.level === "success"
              ? IoCheckmarkCircle
              : IoInformationCircle;

        return (
          <div
            key={toast.id}
            className={styles.toast}
            style={{ borderLeftColor: accent }}
            role={toast.level === "error" ? "alert" : "status"}
          >
            <Icon className={styles.icon} style={{ color: accent }} />
            <span className={styles.message}>{toast.message}</span>
            {toast.undo && <UndoButton undo={toast.undo} dismiss={() => onDismiss(toast.id)} />}
            <button className={styles.close} onClick={() => onDismiss(toast.id)} title="Dismiss">
              <IoClose />
            </button>
          </div>
        );
      })}
    </div>
  );
}
