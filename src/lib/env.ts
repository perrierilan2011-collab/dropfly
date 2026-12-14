const rawSupabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? "";
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? "";
const rawSignalingUrl = (import.meta.env.VITE_SIGNALING_URL as string | undefined)?.trim() ?? "";
const rawTurnUrl = (import.meta.env.VITE_TURN_URL as string | undefined)?.trim() ?? "";
const rawTurnUsername = (import.meta.env.VITE_TURN_USERNAME as string | undefined)?.trim() ?? "";
const rawTurnCredential = (import.meta.env.VITE_TURN_CREDENTIAL as string | undefined)?.trim() ?? "";
const rawPublicAppUrl = (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined)?.trim() ?? "";

function isPlaceholder(value: string): boolean {
  return (
    value.length === 0 ||
    value.includes("YOUR_PROJECT") ||
    value.includes("YOUR_SUPABASE") ||
    value.includes("your-project")
  );
}

function normalizeHttpUrl(value: string): string {
  return value.replace(/\/+$/, "");
}

function deriveSignalingUrl(): string {
  if (typeof window === "undefined") return "";
  if (!import.meta.env.DEV) return "";
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.hostname}:8787`;
}

function normalizeWsUrl(value: string): string {
  const trimmed = value.replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^wss?:\/\//i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^http/i, "ws");
  }
  return `wss://${trimmed}`;
}

export const env = {
  supabaseUrl: isPlaceholder(rawSupabaseUrl) ? "" : normalizeHttpUrl(rawSupabaseUrl),
  supabaseAnonKey: isPlaceholder(rawAnonKey) ? "" : rawAnonKey,
  signalingUrl: normalizeWsUrl(
    !rawSignalingUrl || rawSignalingUrl.includes("your-signaling-server")
      ? deriveSignalingUrl()
      : rawSignalingUrl,
  ),
  turn:
    rawTurnUrl && !rawTurnUrl.includes("YOUR_")
      ? {
          urls: rawTurnUrl,
          username: rawTurnUsername,
          credential: rawTurnCredential,
        }
      : null,
  publicAppUrl: rawPublicAppUrl ? normalizeHttpUrl(rawPublicAppUrl) : "",
} as const;

export const setupIssues: string[] = [];

if (!env.supabaseUrl) {
  setupIssues.push("VITE_SUPABASE_URL is missing or still a placeholder.");
}
if (!env.supabaseAnonKey) {
  setupIssues.push("VITE_SUPABASE_ANON_KEY is missing or still a placeholder.");
}
if (!env.signalingUrl) {
  setupIssues.push(
    "VITE_SIGNALING_URL is missing. Set it to the public URL of the DROPly signaling server.",
  );
}

export const isConfigured = setupIssues.length === 0;

export function appBaseUrl(): string {
  if (env.publicAppUrl) return env.publicAppUrl;
  if (typeof window !== "undefined") return window.location.origin;
  return "https://droply.app";
}
