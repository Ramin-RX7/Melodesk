import { useState } from "react";
import type { ArtistInfo } from "../types";
import { ArtworkDialog, artworkButton } from "./ArtworkDialog";

export function ArtistPictureDialog({
  artist,
  current,
  onClose,
  onSaved,
}: {
  artist: ArtistInfo;
  current?: string;
  onClose: () => void;
  onSaved: (info: ArtistInfo) => void;
}) {
  const [picked, setPicked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [invalidPreview, setInvalidPreview] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const picture = picked ?? current;
  const choose = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const file = await window.api.selectArtistImage();
      if (file) {
        setPicked(file);
        setInvalidPreview(false);
        if (file !== picked) setPreviewReady(false);
      }
    } catch {
      setError("Couldn’t open the artist picture.");
    } finally {
      setBusy(false);
    }
  };
  const save = async (value: string | null) => {
    setBusy(true);
    setError(undefined);
    try {
      const updated = await window.api.setArtistPicture(artist.name, value);
      if (!updated) throw new Error("Artist picture was not saved");
      onSaved(updated);
      onClose();
    } catch {
      setError("Couldn’t save the artist picture. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <ArtworkDialog title={`Artist picture for ${artist.name}`} busy={busy} onClose={onClose}>
      {picture && (
        <img
          key={picked ? `preview:${picked}` : picture}
          src={`media://${encodeURIComponent(picture.replace(/\\/g, "/"))}`}
          alt={picked ? "New artist picture preview" : "Current artist picture"}
          onLoad={() => {
            if (picked) setPreviewReady(true);
          }}
          onError={() => {
            if (picked) setInvalidPreview(true);
          }}
          style={{
            alignSelf: "flex-start",
            width: 200,
            height: 200,
            objectFit: "contain",
            borderRadius: 8,
          }}
        />
      )}
      {invalidPreview && (
        <p role="alert">This image couldn’t be displayed. Choose a different image.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
        <button
          type="button"
          className={artworkButton}
          disabled={busy}
          onClick={() => void choose()}
        >
          {picked ? "Choose another photo" : artist.picture ? "Replace photo" : "Choose photo"}
        </button>
        {artist.picture && (
          <button
            type="button"
            className={artworkButton}
            disabled={busy}
            onClick={() => void save(null)}
          >
            Reset to track artwork
          </button>
        )}
        <button type="button" className={artworkButton} disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className={artworkButton}
          disabled={busy || !picked || !previewReady || invalidPreview}
          onClick={() => {
            if (picked) void save(picked);
          }}
        >
          Save photo
        </button>
      </div>
    </ArtworkDialog>
  );
}
