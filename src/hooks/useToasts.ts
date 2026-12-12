import { useCallback, useEffect, useRef, useState } from "react";

import { AppNotification } from "../renderer/types";

export type UndoAction = {
  key: string;
  expiresAt: number;
  run: () => boolean | Promise<boolean>;
};

export type Toast = AppNotification & { id: number; undo?: UndoAction };

const DURATION_MS: Record<AppNotification["level"], number> = {
  info: 5000,
  success: 4000,
  error: 9000,
};
const MAX_VISIBLE = 4;

// Toast queue for the whole app. UI code calls `showToast`; messages from the main process
// (folder changes, damaged playlists, …) arrive through window.api.onNotification.
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismissToast = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const enqueue = useCallback(
    (notification: AppNotification, undo?: UndoAction) => {
      const duration = undo ? undo.expiresAt - Date.now() : DURATION_MS[notification.level];
      if (duration <= 0) return;
      const id = nextId.current++;
      setToasts((prev) => {
        const next = [
          ...prev.filter((t) => !undo || t.undo?.key !== undo.key),
          { ...notification, id, undo },
        ];
        // Routine messages must not cut short an available undo.
        const ordinary = next.filter((t) => !t.undo).map((t) => t.id);
        const slots = Math.max(0, MAX_VISIBLE - (next.length - ordinary.length));
        const visible = new Set(ordinary.slice(Math.max(0, ordinary.length - slots)));
        return next.filter((t) => t.undo || visible.has(t.id));
      });
      timers.current.set(
        id,
        setTimeout(() => dismissToast(id), duration),
      );
    },
    [dismissToast],
  );

  const showToast = useCallback(
    (notification: AppNotification, undo?: UndoAction) => {
      const request = notification.playlistUndo;
      if (!request) {
        enqueue(notification, undo);
        return;
      }
      enqueue(notification, {
        key: `playlist:${request.playlistId}`,
        expiresAt: request.expiresAt,
        run: async () => {
          const result = await window.api
            .undoPlaylistRemoval(request.playlistId, request.token)
            .catch(() => "write-failed" as const);
          if (result === "restored") return true;
          if (result === "write-failed") {
            enqueue({ level: "error", message: "Couldn't restore the playlist. Try Undo again." });
            return false;
          }
          enqueue({ level: "info", message: "Undo is no longer available for this playlist." });
          return true;
        },
      });
    },
    [enqueue],
  );

  useEffect(() => {
    const unsubscribe = window.api.onNotification(showToast);
    window.api
      .takePendingNotifications()
      .then((pending) => pending.forEach((notification) => showToast(notification)));
    return unsubscribe;
  }, [showToast]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  return { toasts, showToast, dismissToast };
}
