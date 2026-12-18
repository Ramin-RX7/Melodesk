import { useEffect, useId, useRef, useState } from "react";
import styles from "./ConfirmDialog/ConfirmDialog.module.css";
import { colors } from "../theme/colors";

type Props = {
  title: string;
  submitLabel: string;
  themeColor: string;
  summary?: string;
  canSave?: boolean;
  initialName?: string;
  onSmartType?: (name: string) => void;
  onCancel: () => void;
  /** Return an error message to keep the draft open. */
  onSave: (name: string) => Promise<string | void>;
};

export function PlaylistNameDialog({
  title,
  submitLabel,
  themeColor,
  summary,
  canSave = true,
  initialName = "",
  onSmartType,
  onCancel,
  onSave,
}: Props) {
  const titleId = useId();
  const summaryId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const previousFocus = document.activeElement;
    inputRef.current?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  const submit = async () => {
    if (!name.trim() || !canSave || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const message = await onSave(name.trim());
      if (message) setError(message);
    } catch (error) {
      console.error("Failed to save playlist:", error);
      setError("The playlist couldn't be saved. Try again.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <div
      className={styles.overlay}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !inFlight.current) onCancel();
      }}
      onMouseUp={(event) => event.stopPropagation()}
    >
      <form
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={summary ? summaryId : undefined}
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            if (!inFlight.current) onCancel();
          }
          if (event.key === "Tab") {
            const controls = event.currentTarget.querySelectorAll<HTMLElement>(
              "input, select:not(:disabled), button:not(:disabled)",
            );
            const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
            if (document.activeElement === edge) {
              event.preventDefault();
              (event.shiftKey ? controls[controls.length - 1] : controls[0])?.focus();
            }
          }
        }}
      >
        <h3 id={titleId} className={styles.title} style={{ margin: 0 }}>
          {title}
        </h3>
        {summary && (
          <p id={summaryId} className={styles.message} style={{ margin: 0 }}>
            {summary}
          </p>
        )}
        <label className={styles.message}>
          Playlist name
          <input
            ref={inputRef}
            type="text"
            placeholder="Playlist name"
            value={name}
            readOnly={saving}
            onChange={(event) => setName(event.target.value)}
            style={{
              display: "block",
              width: "100%",
              boxSizing: "border-box",
              backgroundColor: colors.bgInput,
              border: `1px solid ${colors.border}`,
              borderRadius: "8px",
              padding: "8px 12px",
              color: colors.textPrimary,
              marginTop: "4px",
            }}
          />
        </label>
        {onSmartType && (
          <label
            className={styles.message}
            style={{ display: "flex", alignItems: "center", gap: 8 }}
          >
            <input
              type="checkbox"
              checked={false}
              disabled={saving}
              onChange={() => onSmartType(name)}
              style={{ accentColor: themeColor }}
            />
            Smart playlist
          </label>
        )}
        {error && (
          <div role="alert" className={styles.message}>
            {error}
          </div>
        )}
        <div className={styles.buttons}>
          <button type="button" className={styles.button} onClick={onCancel} disabled={saving}>
            Cancel
          </button>
          <button
            type="submit"
            className={`${styles.button} ${styles.primary}`}
            disabled={!name.trim() || !canSave || saving}
            style={{
              backgroundColor: themeColor,
              opacity: !name.trim() || !canSave || saving ? 0.5 : 1,
            }}
          >
            {saving ? "Saving…" : submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
