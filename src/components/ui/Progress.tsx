import { cn } from "@/lib/utils";

export function Progress({
  value,
  className,
  tone = "violet",
  indeterminate = false,
  size = "md",
}: {
  value?: number;
  className?: string;
  tone?: "violet" | "success" | "warning" | "danger";
  indeterminate?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const clamped = Math.max(0, Math.min(1, value ?? 0));
  const tones = {
    violet: "bg-gradient-to-r from-violet-600 to-violet-400",
    success: "bg-gradient-to-r from-emerald-500 to-emerald-400",
    warning: "bg-gradient-to-r from-amber-500 to-amber-400",
    danger: "bg-gradient-to-r from-red-500 to-red-400",
  } as const;
  const heights = { sm: "h-1", md: "h-1.5", lg: "h-2.5" } as const;

  return (
    <div
      className={cn("relative w-full overflow-hidden rounded-full bg-ink-700/80", heights[size], className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(clamped * 100)}
    >
      {indeterminate ? (
        <div className="absolute inset-0 overflow-hidden">
          <div className="h-full w-1/3 animate-[shimmer_1.4s_ease-in-out_infinite] rounded-full bg-violet-500/80" />
        </div>
      ) : (
        <div
          className={cn("h-full rounded-full transition-[width] duration-300 ease-out", tones[tone])}
          style={{ width: `${clamped * 100}%` }}
        />
      )}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-violet-400",
        className,
      )}
      aria-hidden="true"
    />
  );
}
