import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "D";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

export function Avatar({
  src,
  name,
  className,
  imgClassName,
}: {
  src?: string | null;
  name: string;
  className?: string;
  imgClassName?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImage = Boolean(src) && !failed;

  return (
    <span
      className={cn(
        "relative inline-flex h-9 w-9 shrink-0 select-none items-center justify-center overflow-hidden rounded-full border border-ink-600 bg-gradient-to-br from-violet-500/30 to-ink-700 font-display text-xs font-semibold text-violet-100",
        className,
      )}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          src={src ?? undefined}
          alt=""
          className={cn("h-full w-full object-cover", imgClassName)}
          onError={() => setFailed(true)}
          referrerPolicy="no-referrer"
          loading="lazy"
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}
