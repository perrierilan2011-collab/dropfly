import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { copyText, cn } from "@/lib/utils";
import { useToast } from "@/context/ToastContext";

export function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  className,
  variant = "subtle",
  onCopied,
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  variant?: "subtle" | "ghost" | "primary";
  onCopied?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  const { pushToast } = useToast();

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const handleCopy = async () => {
    const ok = await copyText(value);
    if (!ok) {
      pushToast({
        tone: "error",
        title: "Couldn't copy automatically",
        description: "Select the link and copy it manually.",
      });
      return;
    }
    setCopied(true);
    onCopied?.();
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const styles =
    variant === "primary"
      ? "border-violet-400/40 bg-violet-500 text-white hover:bg-violet-400"
      : variant === "ghost"
        ? "border-transparent text-muted hover:bg-white/[0.05] hover:text-white"
        : "border-ink-600 bg-ink-800 text-white hover:border-ink-500 hover:bg-ink-700";

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className={cn(
        "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-all duration-200",
        styles,
        className,
      )}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-success" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      {copied ? copiedLabel : label}
    </button>
  );
}

export function ShareLinkBox({
  url,
  displayUrl,
  className,
  compact = false,
}: {
  url: string;
  displayUrl?: string;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-xl border border-ink-600 bg-ink-950/80 p-1.5 pl-3",
        className,
      )}
    >
      <span
        className={cn(
          "min-w-0 flex-1 truncate font-mono text-muted",
          compact ? "text-[11px]" : "text-xs",
        )}
        title={url}
      >
        {displayUrl ?? url.replace(/^https?:\/\//i, "")}
      </span>
      <CopyButton value={url} variant="subtle" label={compact ? "Copy" : "Copy link"} />
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent text-muted transition-colors hover:bg-white/[0.05] hover:text-white"
        aria-label="Open share page in a new tab"
        title="Open share page"
      >
        <ExternalLink className="h-3.5 w-3.5" />
      </a>
    </div>
  );
}
