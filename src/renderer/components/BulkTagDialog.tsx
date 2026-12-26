import { useEffect, useMemo, useRef, useState } from "react";
import {
  BULK_TAG_FIELDS,
  type BulkTagEdits,
  type BulkTagResult,
  type BulkTagTrack,
} from "../../types/bulkTags";
import { bulkTagChanges, normalizeBulkTagEdits } from "../../utils/bulkTags";
import type { FileItem } from "../types";
import { ArtworkDialog, artworkButton } from "./ArtworkDialog";
import { VirtualGrid } from "./VirtualGrid";
import styles from "./BulkTagDialog.module.css";

const labels = {
  artist: "Artist",
  albumArtist: "Album Artist",
  album: "Album",
  genre: "Genre",
  year: "Year",
};

const messages = {
  unsupported: "Only MP3 and MP4 files can be edited.",
  unavailable: "The file is unavailable or outside the library.",
  "read-failed": "Couldn’t read this file’s tags.",
  saved: "Saved",
  unchanged: "No changes needed",
  changed: "File changed or is unavailable. Reopen the editor to review it again.",
  "unsupported-tag": "This file’s tags couldn’t be updated safely.",
  "write-failed": "Couldn’t save. Check whether the file is read-only or in use.",
};

export function BulkTagDialog({ tracks, onClose }: { tracks: FileItem[]; onClose: () => void }) {
  const [files, setFiles] = useState<BulkTagTrack[]>();
  const [draft, setDraft] = useState<BulkTagEdits>({});
  const [excluded, setExcluded] = useState(new Set<string>());
  const [results, setResults] = useState<Map<string, BulkTagResult["status"]>>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    void window.api
      .getBulkTagTracks(tracks.map(({ path }) => path))
      .then((value) => {
        if (active) setFiles(value);
      })
      .catch(() => {
        if (active) setError("Couldn’t load the selected files.");
      });
    return () => {
      active = false;
    };
  }, [tracks]);

  const trackByPath = useMemo(() => new Map(tracks.map((track) => [track.path, track])), [tracks]);
  const shared = useMemo(() => {
    const editable = files?.filter((file) => file.status === "ready") ?? [];
    return BULK_TAG_FIELDS.map((field) => {
      const values = new Set(editable.map(({ values }) => values[field] ?? ""));
      return values.size > 1 ? "Mixed values" : [...values][0] || "Empty";
    });
  }, [files]);
  const edits = normalizeBulkTagEdits(draft);
  const hasEdits = Object.values(draft).some(Boolean);
  const rows = (files ?? []).map((file) => ({
    file,
    changes: file.status === "ready" && edits ? bulkTagChanges(file.values, edits) : [],
  }));
  const targets = rows.flatMap(({ file, changes }) =>
    file.status === "ready" && changes.length && !excluded.has(file.path)
      ? [{ path: file.path, revision: file.revision }]
      : [],
  );
  const skipped = rows.filter(({ file }) => file.status !== "ready").length;
  const saved = results ? [...results.values()].filter((status) => status === "saved").length : 0;
  const failed = results
    ? [...results.values()].filter((status) => status !== "saved" && status !== "unchanged").length
    : 0;

  const save = async () => {
    if (!edits || !targets.length || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const result = await window.api.saveBulkTags(targets, edits);
      if (result === null) {
        setError("Couldn’t save these edits. Review the values and try again.");
      } else {
        setResults(new Map(result.map(({ path, status }) => [path, status])));
      }
    } catch (error) {
      console.error("Couldn’t save bulk tags:", error);
      setError("Couldn’t confirm the save. Reopen the editor to review the current tags.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <ArtworkDialog title="Edit Tags" busy={saving} onClose={onClose}>
      {!files && !error && <p role="status">Reading selected tracks…</p>}
      {!!files?.some(({ status }) => status === "ready") && !results && (
        <div className={styles.fields}>
          {BULK_TAG_FIELDS.map((field, index) => {
            const edit = draft[field];
            const value = edit && "value" in edit ? edit.value : "";
            return (
              <div key={field} className={styles.field}>
                <span>
                  {labels[field]}
                  <small title={shared[index]}>{shared[index]}</small>
                </span>
                <select
                  aria-label={`${labels[field]} action`}
                  value={edit?.mode ?? ""}
                  disabled={saving}
                  onChange={(event) => {
                    const mode = event.currentTarget.value;
                    const next =
                      mode === "fill" || mode === "replace"
                        ? { mode, value }
                        : mode === "clear"
                          ? { mode }
                          : undefined;
                    setDraft({ ...draft, [field]: next });
                  }}
                >
                  <option value="">Leave unchanged</option>
                  <option value="replace">Replace</option>
                  <option value="fill">Fill missing only</option>
                  <option value="clear">Clear</option>
                </select>
                {edit && "value" in edit && (
                  <input
                    aria-label={`New ${labels[field].toLowerCase()}`}
                    inputMode={field === "year" ? "numeric" : undefined}
                    maxLength={field === "year" ? 4 : 1024}
                    value={value}
                    disabled={saving}
                    onChange={(event) =>
                      setDraft({ ...draft, [field]: { ...edit, value: event.currentTarget.value } })
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
      {!edits && hasEdits && !results && (
        <p className={styles.summary}>Enter a value for each edit. Year needs four digits.</p>
      )}
      {files && (
        <>
          <p role="status" className={styles.summary}>
            {results
              ? `${saved} saved · ${failed} failed`
              : `${targets.length} to change · ${skipped} unavailable · ${files.length} selected`}
          </p>
          <div className={styles.preview} tabIndex={0} role="region" aria-label="Track preview">
            <VirtualGrid
              items={rows}
              gap={4}
              estimateRowHeight={72}
              getKey={({ file }) => file.path}
              renderItem={({ file, changes }) => {
                const track = trackByPath.get(file.path);
                const title = track?.metadata?.title || track?.name || file.path;
                const status = results?.get(file.path);
                const message = status
                  ? messages[status]
                  : file.status !== "ready"
                    ? messages[file.status]
                    : undefined;
                return (
                  <div className={styles.track}>
                    {file.status === "ready" && changes.length > 0 && !results && (
                      <input
                        type="checkbox"
                        aria-label={`Include ${title}`}
                        checked={!excluded.has(file.path)}
                        disabled={saving}
                        onChange={(event) => {
                          const next = new Set(excluded);
                          if (event.currentTarget.checked) next.delete(file.path);
                          else next.add(file.path);
                          setExcluded(next);
                        }}
                      />
                    )}
                    <div className={styles.trackInfo}>
                      <strong title={file.path}>{title}</strong>
                      {message ? (
                        <small>{message}</small>
                      ) : changes.length && !results ? (
                        changes.map(({ field, before, after }) => (
                          <small key={field}>
                            {labels[field]} · {before || "Empty"} → {after || "Empty"}
                          </small>
                        ))
                      ) : (
                        <small>{results ? "Skipped" : messages.unchanged}</small>
                      )}
                    </div>
                  </div>
                );
              }}
            />
          </div>
        </>
      )}
      {error && (
        <p role="alert" className={styles.summary}>
          {error}
        </p>
      )}
      <div className={styles.buttons}>
        <button type="button" className={artworkButton} disabled={saving} onClick={onClose}>
          {results ? "Done" : "Cancel"}
        </button>
        {!results && (
          <button
            type="button"
            className={`${artworkButton} ${styles.apply}`}
            disabled={!targets.length || saving}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : "Apply changes"}
          </button>
        )}
      </div>
    </ArtworkDialog>
  );
}
