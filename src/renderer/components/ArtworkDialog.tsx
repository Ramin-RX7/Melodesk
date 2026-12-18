import { useEffect, useId, useRef, type ReactNode } from "react";
import styles from "./ConfirmDialog/ConfirmDialog.module.css";

export const artworkButton = styles.button;

export function ArtworkDialog({
  title,
  children,
  busy,
  width = 650,
  onClose,
}: {
  title: string;
  children: ReactNode;
  busy?: boolean;
  width?: number;
  onClose: () => void;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    (dialog.current?.querySelector<HTMLElement>("[data-initial-focus]") ?? dialog.current)?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <div
      className={styles.overlay}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
      onMouseUp={(event) => event.stopPropagation()}
    >
      <div
        ref={dialog}
        className={styles.dialog}
        style={{ width: `min(${width}px, 100%)`, overflowY: "auto", boxSizing: "border-box" }}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={heading}
        aria-busy={busy}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            if (!busy) onClose();
          }
          if (event.key === "Tab") {
            const controls = event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex='0']",
            );
            const visible = Array.from(controls).filter(
              (control) => !control.closest("details:not([open])") || control.matches("summary"),
            );
            const first = visible[0];
            const last = visible[visible.length - 1];
            if (
              event.shiftKey &&
              (document.activeElement === first || document.activeElement === dialog.current)
            ) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <h3 id={heading} className={styles.title} style={{ margin: 0 }}>
          {title}
        </h3>
        {children}
      </div>
    </div>
  );
}
