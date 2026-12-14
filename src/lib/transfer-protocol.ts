/**
 * Application-level protocol carried inside the WebRTC DataChannel.
 *
 * Control frames are JSON strings. File bytes are binary ArrayBuffers sent
 * strictly between a `file-start` and a `file-end` control frame. Data channels
 * are ordered and reliable, so a binary chunk always belongs to the file
 * announced immediately before it.
 */

export type HostMessage =
  | {
      t: "file-start";
      fileId: string;
      offset: number;
      size: number;
    }
  | {
      t: "file-end";
      fileId: string;
      bytes: number;
    }
  | {
      t: "error";
      code: string;
      message: string;
    };

export type ReceiverMessage =
  | {
      t: "ready";
      fileId: string;
      offset: number;
    }
  | {
      t: "progress";
      fileId: string;
      received: number;
    }
  | {
      t: "cancel";
      reason?: string;
    }
  | {
      t: "done";
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function safeInt(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
  if (value < min || value > max) return null;
  return value;
}

export function parseHostMessage(raw: unknown): HostMessage | null {
  if (typeof raw !== "string" || raw.length > 64 * 1024) return null;

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(json) || typeof json.t !== "string") return null;

  switch (json.t) {
    case "file-start": {
      if (typeof json.fileId !== "string") return null;
      const offset = safeInt(json.offset);
      const size = safeInt(json.size);
      if (offset === null || size === null || offset > size) return null;
      return { t: "file-start", fileId: json.fileId, offset, size };
    }
    case "file-end": {
      if (typeof json.fileId !== "string") return null;
      const bytes = safeInt(json.bytes);
      if (bytes === null) return null;
      return { t: "file-end", fileId: json.fileId, bytes };
    }
    case "error": {
      return {
        t: "error",
        code: typeof json.code === "string" ? json.code.slice(0, 100) : "ERROR",
        message:
          typeof json.message === "string"
            ? json.message.slice(0, 500)
            : "Transfer error",
      };
    }
    default:
      return null;
  }
}

export function parseReceiverMessage(raw: unknown): ReceiverMessage | null {
  if (typeof raw !== "string" || raw.length > 64 * 1024) return null;

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(json) || typeof json.t !== "string") return null;

  switch (json.t) {
    case "ready": {
      if (typeof json.fileId !== "string") return null;
      const offset = safeInt(json.offset);
      if (offset === null) return null;
      return { t: "ready", fileId: json.fileId, offset };
    }
    case "progress": {
      if (typeof json.fileId !== "string") return null;
      const received = safeInt(json.received);
      if (received === null) return null;
      return { t: "progress", fileId: json.fileId, received };
    }
    case "cancel":
      return {
        t: "cancel",
        reason: typeof json.reason === "string" ? json.reason.slice(0, 200) : undefined,
      };
    case "done":
      return { t: "done" };
    default:
      return null;
  }
}

export function hostControl(message: HostMessage): string {
  return JSON.stringify(message);
}

export function receiverControl(message: ReceiverMessage): string {
  return JSON.stringify(message);
}
