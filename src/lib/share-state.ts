import { isExpired } from "./format";
import type { ShareWithFiles } from "./database.types";
import type { HostLocalState, HostSnapshot } from "./host-engine";

export type ShareStateKind =
  | "online"
  | "offline"
  | "checking"
  | "expired"
  | "paused"
  | "needs-access"
  | "unavailable"
  | "empty";

export type ShareTone = "success" | "warning" | "danger" | "muted" | "violet";

export interface ShareStateInfo {
  kind: ShareStateKind;
  label: string;
  tone: ShareTone;
  detail: string;
  local: HostLocalState | undefined;
}

/**
 * Derive the owner-facing state of a share.
 *
 * ONLINE is only ever reported when the signaling server has confirmed this
 * browser is hosting the share (`presence.online === true`) AND the local files
 * are verified as readable. Everything else is honestly reported as offline,
 * checking or needing attention.
 */
export function deriveShareState(
  share: ShareWithFiles,
  snapshot: HostSnapshot,
): ShareStateInfo {
  const local = snapshot.local[share.id];

  if (isExpired(share.expires_at)) {
    return {
      kind: "expired",
      label: "Expired",
      tone: "muted",
      detail: "The expiry date has passed. Recipients can no longer download this share.",
      local,
    };
  }

  if (!share.is_active) {
    return {
      kind: "paused",
      label: "Paused",
      tone: "warning",
      detail: "This share is paused. Recipients see it as paused. Resume it to host again.",
      local,
    };
  }

  if (share.share_files.length === 0) {
    return {
      kind: "empty",
      label: "No files",
      tone: "muted",
      detail: "Add at least one file before this share can go online.",
      local,
    };
  }

  if (!snapshot.loaded && !local) {
    return {
      kind: "checking",
      label: "Checking files",
      tone: "violet",
      detail: "Verifying which local files are available on this device.",
      local,
    };
  }

  if (local && !local.ready) {
    if (local.needsPermission) {
      return {
        kind: "needs-access",
        label: "Access needed",
        tone: "warning",
        detail:
          local.reason ??
          "Your browser needs permission to read these files again before the share can go back online.",
        local,
      };
    }
    return {
      kind: "unavailable",
      label: "Files missing",
      tone: "danger",
      detail:
        local.reason ??
        "The files for this share are not available on this device. Re-link them to host again.",
      local,
    };
  }

  const presence = snapshot.presence[share.id];
  const hostConnected = snapshot.status === "ready";

  if (presence?.online === true && local?.ready === true && hostConnected) {
    return {
      kind: "online",
      label: "Online",
      tone: "success",
      detail: "Recipients can download directly from this browser right now.",
      local,
    };
  }

  if (!hostConnected) {
    return {
      kind: "offline",
      label: "Host offline",
      tone: "muted",
      detail:
        "This browser is not connected to the signaling server, so the share is shown offline. It reconnects automatically.",
      local,
    };
  }

  return {
    kind: "checking",
    label: "Going online…",
    tone: "violet",
    detail: "Verifying the host connection with the signaling server.",
    local,
  };
}
