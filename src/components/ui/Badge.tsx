import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type BadgeVariant =
  | "neutral"
  | "violet"
  | "success"
  | "warning"
  | "danger"
  | "outline";

const variants: Record<BadgeVariant, string> = {
  neutral: "border-ink-600 bg-ink-800/80 text-muted",
  violet: "border-violet-500/25 bg-violet-500/10 text-violet-200",
  success: "border-success/20 bg-success/10 text-success",
  warning: "border-warning/20 bg-warning/10 text-warning",
  danger: "border-danger/20 bg-danger/10 text-danger",
  outline: "border-ink-600 bg-transparent text-muted",
};

export function Badge({
  children,
  variant = "neutral",
  className,
  dot = false,
}: {
  children: ReactNode;
  variant?: BadgeVariant;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-5",
        variants[variant],
        className,
      )}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function StatusDot({
  tone = "success",
  pulse = true,
  className,
}: {
  tone?: "success" | "warning" | "danger" | "muted" | "violet";
  pulse?: boolean;
  className?: string;
}) {
  const colors = {
    success: "bg-success",
    warning: "bg-warning",
    danger: "bg-danger",
    muted: "bg-muted/60",
    violet: "bg-violet-400",
  } as const;
  const ring = {
    success: "bg-success/40",
    warning: "bg-warning/40",
    danger: "bg-danger/40",
    muted: "bg-muted/20",
    violet: "bg-violet-400/40",
  } as const;

  return (
    <span className={cn("relative inline-flex h-2 w-2 shrink-0", className)} aria-hidden="true">
      {pulse && (
        <span
          className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-60", ring[tone])}
        />
      )}
      <span className={cn("relative inline-flex h-2 w-2 rounded-full", colors[tone])} />
    </span>
  );
}
