import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { IoSearch } from "react-icons/io5";
import { colors } from "../theme/colors";
import type {
  FileItem,
  LyricsCandidate,
  LyricsCooldown,
  LyricsFailure,
  LyricsState,
} from "../types";

type Props = {
  track: FileItem;
  onClose: () => void;
  onTrackUpdated: (track: FileItem) => void;
};

const messages: Record<Exclude<LyricsFailure["status"], "cooldown">, string> = {
  unsupported: "Lyrics can be saved to MP3 files in your library.",
  "unsupported-tag": "This MP3’s tags can’t be safely updated.",
  changed: "This file changed on disk. Reload its lyrics before trying again.",
  "invalid-text": "Enter lyrics under 64 KB in plain text.",
  "read-failed": "The lyrics couldn’t be read from this file.",
  "write-failed": "The lyrics couldn’t be saved. Check that the file is writable and try again.",
  "no-match": "No matching song was found on LRCLIB.",
  "no-plain-lyrics": "LRCLIB has no plain lyrics for this song.",
  timeout: "The lyrics lookup timed out. Try again.",
  "provider-error": "Couldn’t reach LRCLIB or read its response. Try again.",
};

const button: CSSProperties = {
  backgroundColor: colors.bgControl,
  border: `1px solid ${colors.border}`,
  color: colors.textPrimary,
  padding: "8px 12px",
  borderRadius: "8px",
};

export function LyricsDialog({ track, onClose, onTrackUpdated }: Props) {
  const headingId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const active = useRef(false);
  const inFlight = useRef(false);
  const [state, setState] = useState<LyricsState>();
  const [failure, setFailure] = useState<LyricsFailure>();
  const [cooldown, setCooldown] = useState<LyricsCooldown>();
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState<"fetch" | "save" | "reload">();
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState<string>();
  const [candidates, setCandidates] = useState<LyricsCandidate[]>();
  const [source, setSource] = useState<LyricsCandidate>();
  const editing = draft !== undefined;

  const isMp3 = track.name.toLowerCase().endsWith(".mp3");
  useEffect(() => {
    let current = true;
    active.current = true;
    const previousFocus = document.activeElement;
    dialog.current?.focus();
    if (isMp3) {
      void window.api
        .getLyricsState(track.path)
        .catch((): LyricsState => ({ status: "read-failed" }))
        .then((result) => {
          if (!current) return;
          setState(result);
          if (result.status === "ready" && result.cooldown) {
            setSeconds(Math.max(0, Math.ceil((result.cooldown.retryAt - Date.now()) / 1000)));
            setCooldown(result.cooldown);
          }
        });
    }
    return () => {
      current = false;
      active.current = false;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [isMp3, track.path]);

  useEffect(() => {
    if (editing) editor.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (!cooldown) return;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((cooldown.retryAt - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) setCooldown(undefined);
    }, 250);
    return () => clearInterval(timer);
  }, [cooldown]);

  const endEdit = () => {
    setDraft(undefined);
    setCandidates(undefined);
    setSource(undefined);
  };

  const run = async (action: NonNullable<typeof busy>) => {
    if (inFlight.current || (action !== "reload" && state?.status !== "ready")) return;
    inFlight.current = true;
    setBusy(action);
    setSaved(false);
    setFailure(undefined);
    try {
      const revision = state?.status === "ready" ? state.revision : "";
      const result =
        action === "fetch"
          ? await window.api.fetchLyrics(track.path, revision)
          : action === "save"
            ? await window.api.saveLyrics(track.path, revision, draft ?? "")
            : await window.api.getLyricsState(track.path);
      if (!active.current) return;
      switch (result.status) {
        case "saved": {
          onTrackUpdated(result.track);
          endEdit();
          setSaved(true);
          setState(undefined);
          const refreshed = await window.api
            .getLyricsState(track.path)
            .catch((): LyricsState => ({ status: "read-failed" }));
          if (active.current) setState(refreshed);
          break;
        }
        case "ready":
          endEdit();
          setState(result);
          break;
        case "review":
          endEdit();
          setCandidates(result.candidates);
          break;
        case "cooldown":
          setSeconds(Math.max(0, Math.ceil((result.retryAt - Date.now()) / 1000)));
          setCooldown(result);
          break;
        default:
          setFailure(result);
      }
    } catch {
      if (active.current) {
        setFailure({
          status:
            action === "fetch"
              ? "provider-error"
              : action === "save"
                ? "write-failed"
                : "read-failed",
        });
      }
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(undefined);
    }
  };

  const searchWeb = () => {
    const title = track.metadata?.title || track.name.replace(/\.[^.]+$/, "");
    const artists = track.metadata?.artists?.join(" ") || track.metadata?.artist;
    const query = [artists, title, "lyrics"].filter(Boolean).join(" ");
    void window.api.openExternalUrl(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
  };

  const error = failure ?? (state?.status !== "ready" ? state : undefined);
  const canEdit = state?.status === "ready" && !busy && failure?.status !== "changed";
  const lyrics = state?.status === "ready" ? state.lyrics : track.metadata?.lyrics;

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: colors.overlay70,
        display: "grid",
        placeItems: "center",
        zIndex: 9999,
        backdropFilter: "blur(4px)",
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
          if (event.key === "Tab") {
            const controls = event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), textarea:not(:disabled)",
            );
            const first = controls[0];
            const last = controls[controls.length - 1];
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
        style={{
          width: "min(700px, 85vw)",
          maxHeight: "80vh",
          overflowY: "auto",
          backgroundColor: colors.bgSurface,
          border: `1px solid ${colors.borderSubtle}`,
          borderRadius: "16px",
          padding: "24px",
          color: colors.textPrimary,
          boxShadow: `0 10px 40px ${colors.overlay50}`,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            marginBottom: "16px",
          }}
        >
          <h2 id={headingId} style={{ margin: 0 }}>
            Lyrics
          </h2>
          <button type="button" onClick={onClose} aria-label="Close lyrics" style={button}>
            ×
          </button>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {isMp3 && state?.status !== "unsupported" && (
            <>
              <button
                type="button"
                style={button}
                disabled={!canEdit || seconds > 0 || draft !== undefined}
                onClick={() => void run("fetch")}
              >
                {busy === "fetch"
                  ? "Fetching lyrics…"
                  : seconds
                    ? `Fetch Lyrics (${seconds}s)`
                    : "Fetch Lyrics"}
              </button>
              <button
                type="button"
                style={button}
                disabled={!canEdit || draft !== undefined}
                onClick={() => {
                  endEdit();
                  setFailure(undefined);
                  setSaved(false);
                  setDraft(lyrics ?? "");
                }}
              >
                Edit Lyrics
              </button>
            </>
          )}
          <button type="button" style={button} onClick={searchWeb}>
            <IoSearch aria-hidden /> Search Web
          </button>
        </div>
        {isMp3 && !state && !busy && <p role="status">Reading lyrics…</p>}
        {cooldown && seconds > 0 && (
          <p role="status">
            {cooldown.reason === "rate-limit"
              ? "LRCLIB has limited requests. Try again when the countdown ends."
              : "LRCLIB is busy. Try again when the countdown ends."}
          </p>
        )}
        {error && error.status !== "cooldown" && <p role="status">{messages[error.status]}</p>}
        {(error?.status === "changed" || error?.status === "read-failed") && (
          <button type="button" style={button} disabled={!!busy} onClick={() => void run("reload")}>
            Reload Lyrics
          </button>
        )}
        {saved && <p role="status">Lyrics saved to the file.</p>}
        {candidates && (
          <ul style={{ padding: 0, listStyle: "none", display: "grid", gap: "8px" }}>
            {candidates.map((candidate) => (
              <li key={candidate.id}>
                <button
                  type="button"
                  style={button}
                  disabled={!!busy}
                  onClick={() => {
                    setCandidates(undefined);
                    setSource(candidate);
                    setDraft(candidate.text);
                  }}
                >
                  {[
                    candidate.title,
                    candidate.artist,
                    candidate.album,
                    `${Math.floor(candidate.duration / 60)}:${String(Math.floor(candidate.duration % 60)).padStart(2, "0")}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </button>
              </li>
            ))}
          </ul>
        )}
        {draft === undefined ? (
          <p
            style={{
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              lineHeight: 1.8,
              color: colors.textSecondary,
              userSelect: "text",
            }}
          >
            {lyrics || "No lyrics available for this song."}
          </p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run("save");
            }}
          >
            {source && (
              <p>
                From LRCLIB · {source.title} · {source.artist}
                {lyrics && ". Saving replaces the lyrics on this file."}
              </p>
            )}
            <label style={{ display: "block", margin: "16px 0 8px" }}>
              Lyrics text
              <textarea
                ref={editor}
                rows={10}
                value={draft}
                dir="auto"
                onChange={(event) => setDraft(event.target.value)}
                readOnly={busy === "save"}
                style={{
                  display: "block",
                  width: "100%",
                  boxSizing: "border-box",
                  padding: "10px",
                  resize: "vertical",
                  background: colors.bgControl,
                  color: colors.textPrimary,
                  border: `1px solid ${colors.border}`,
                  font: "inherit",
                  marginTop: "8px",
                }}
              />
            </label>
            <div style={{ display: "flex", gap: "8px" }}>
              <button type="submit" style={button} disabled={!canEdit || !draft.trim()}>
                {busy === "save" ? "Saving lyrics…" : "Save Lyrics"}
              </button>
              <button
                type="button"
                style={button}
                disabled={!!busy}
                onClick={() => {
                  endEdit();
                  if (failure?.status !== "changed") setFailure(undefined);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
