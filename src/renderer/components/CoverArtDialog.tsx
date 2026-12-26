import { VideoBadge } from "./VideoArtwork";
import { useEffect, useState } from "react";
import { IoImageOutline } from "react-icons/io5";
import { artistsOf, formatArtists } from "../../utils/metadata";
import { colors } from "../theme/colors";
import type {
  CoverArtImage,
  CoverArtResult,
  CoverArtScope,
  CoverArtTargets,
  FileItem,
} from "../types";
import { ArtworkDialog, artworkButton } from "./ArtworkDialog";
import { VirtualGrid } from "./VirtualGrid";

const empty = new Set<string>();
const errorLabels = {
  changed: "File changed or is unavailable. Review the latest tracks before retrying.",
  "unsupported-tag": "This file’s tags can’t be safely updated.",
  "write-failed": "Couldn’t write the file. Check whether it’s read-only or in use.",
};
const coverUrl = (file: string) => `media://${encodeURIComponent(file.replace(/\\/g, "/"))}`;

export function CoverArtDialog({
  scope,
  onClose,
  onSaved,
}: {
  scope: CoverArtScope;
  onClose: () => void;
  onSaved: (tracks: FileItem[]) => void;
}) {
  const [targets, setTargets] = useState<CoverArtTargets>();
  const [selected, setSelected] = useState(empty);
  const [results, setResults] = useState(new Map<string, CoverArtResult["results"][number]>());
  const [image, setImage] = useState<CoverArtImage>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void window.api
      .getCoverArtTargets(scope)
      .then((value) => {
        if (!active) return;
        setTargets(value);
        setSelected(
          new Set(
            value.tracks
              .filter(
                ({ track, revision }) =>
                  revision &&
                  (scope.type === "song" ? track.path === scope.path : !value.mixedArtists),
              )
              .map(({ track }) => track.path),
          ),
        );
      })
      .catch(() => {
        if (active) setError("Couldn’t load the tracks.");
      });
    return () => {
      active = false;
    };
  }, [scope]);

  const available =
    targets?.tracks.filter(
      ({ track, revision }) =>
        revision &&
        results.get(track.path)?.status !== "saved" &&
        results.get(track.path)?.status !== "changed",
    ) ?? [];
  const toSave = available.filter(({ track }) => selected.has(track.path));
  const selectAvailable = (missingOnly = false) =>
    setSelected(
      new Set(
        available
          .filter(({ track }) => !missingOnly || !track.metadata?.picture)
          .map(({ track }) => track.path),
      ),
    );

  const pickImage = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await window.api.pickCoverArtImage();
      if (next) setImage(next);
    } catch {
      setError(
        "Couldn’t open the image. Choose a valid JPEG or PNG up to 10 MB and 6,000 pixels per side.",
      );
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setTargets(await window.api.getCoverArtTargets(scope));
      setResults(
        (previous) => new Map([...previous].filter(([, result]) => result.status === "saved")),
      );
    } catch {
      setError("Couldn’t reload the tracks.");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!image || !toSave.length || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await window.api.saveCoverArt(
        scope,
        image.token,
        toSave.map(({ track, revision }) => ({ path: track.path, revision: revision! })),
      );
      if (!result) {
        setError("The image is no longer ready to save. Choose it again.");
        return;
      }
      const successful = result.results.flatMap((item) =>
        item.status === "saved" ? [item.track] : [],
      );
      if (successful.length) onSaved(successful);
      setResults(
        (previous) =>
          new Map([...previous, ...result.results.map((item) => [item.path, item] as const)]),
      );
      if (result.albumCover === "write-failed") {
        setError(
          "The checked files were updated where possible, but the album display cover couldn’t be saved.",
        );
      } else if (successful.length === toSave.length) onClose();
    } catch {
      setError("Couldn’t save the cover art. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ArtworkDialog
      title={scope.type === "album" ? "Edit Album Cover" : "Edit Cover Art"}
      busy={busy}
      onClose={onClose}
    >
      <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
        {image ? (
          <img
            src={image.preview}
            alt="New cover preview"
            style={{ width: 90, height: 90, objectFit: "contain", borderRadius: 8 }}
          />
        ) : (
          <IoImageOutline aria-hidden size={42} style={{ color: colors.textMuted }} />
        )}
        <button
          type="button"
          className={artworkButton}
          disabled={busy || !available.length}
          onClick={() => void pickImage()}
        >
          {image ? "Choose another image" : "Choose JPEG or PNG"}
        </button>
      </div>
      {scope.type === "album" && targets?.mixedArtists && (
        <p style={{ color: colors.textMuted, margin: 0 }}>
          This album title includes different artists. Check the tracks you want to update.
        </p>
      )}
      {!targets && !error && <p role="status">Loading tracks…</p>}
      {targets && !targets.tracks.length && <p>No library tracks are available for this edit.</p>}
      {!!targets?.tracks.length && (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <button
              type="button"
              className={artworkButton}
              disabled={busy || !available.length}
              onClick={() => selectAvailable()}
            >
              Select all
            </button>
            <button
              type="button"
              className={artworkButton}
              disabled={busy || !toSave.length}
              onClick={() => setSelected(empty)}
            >
              Clear selection
            </button>
            <button
              type="button"
              className={artworkButton}
              disabled={busy || !available.length}
              onClick={() => selectAvailable(true)}
            >
              Select tracks without a cover
            </button>
          </div>
          <div
            style={{
              height: Math.min(targets.tracks.length * 82, 360),
              overflowY: "auto",
              minHeight: 55,
            }}
          >
            <VirtualGrid
              items={targets.tracks}
              gap={0}
              estimateRowHeight={82}
              getKey={({ track }) => track.path}
              renderItem={({ track, revision, unavailable }) => {
                const result = results.get(track.path);
                const saved = result?.status === "saved";
                const picture = saved ? result.track.metadata?.picture : track.metadata?.picture;
                const status = saved ? "Saved" : result ? errorLabels[result.status] : unavailable;
                return (
                  <label
                    style={{
                      minHeight: 64,
                      display: "flex",
                      gap: 10,
                      alignItems: "center",
                      padding: "8px 4px",
                      borderBottom: `1px solid ${colors.borderSubtle}`,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(track.path)}
                      disabled={!revision || saved || busy || result?.status === "changed"}
                      onChange={(event) => {
                        const next = new Set(selected);
                        if (event.target.checked) next.add(track.path);
                        else next.delete(track.path);
                        setSelected(next);
                      }}
                    />
                    <span style={{ position: "relative", display: "flex", flexShrink: 0 }}>
                      {picture ? (
                        <img
                          src={coverUrl(picture)}
                          alt=""
                          style={{ width: 42, height: 42, objectFit: "cover", borderRadius: 4 }}
                        />
                      ) : (
                        <IoImageOutline aria-hidden size={42} style={{ color: colors.textMuted }} />
                      )}
                      {track.metadata?.hasVideo && <VideoBadge compact />}
                    </span>
                    <span>
                      <strong>{track.metadata?.title || track.name}</strong>
                      <br />
                      <span style={{ color: colors.textMuted }}>
                        {formatArtists(artistsOf(track)).display}
                      </span>
                      {status && (
                        <span style={{ display: "block", color: colors.textMuted, fontSize: 12 }}>
                          {status}
                        </span>
                      )}
                    </span>
                  </label>
                );
              }}
            />
          </div>
        </>
      )}
      {error && (
        <p role="alert" style={{ margin: 0 }}>
          {error}
        </p>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
        {[...results.values()].some((result) => result.status === "changed") && (
          <button
            type="button"
            className={artworkButton}
            disabled={busy}
            onClick={() => void refresh()}
          >
            Review latest tracks
          </button>
        )}
        <button type="button" className={artworkButton} disabled={busy} onClick={onClose}>
          {results.size ? "Close" : "Cancel"}
        </button>
        <button
          type="button"
          className={artworkButton}
          disabled={busy || !image || !toSave.length}
          onClick={() => void save()}
        >
          Save cover ({toSave.length})
        </button>
      </div>
    </ArtworkDialog>
  );
}
