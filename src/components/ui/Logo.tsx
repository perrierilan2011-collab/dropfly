import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("h-9 w-9 shrink-0", className)}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="droply-mark-bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1A162B" />
          <stop offset="1" stopColor="#0C0C14" />
        </linearGradient>
        <linearGradient id="droply-mark-drop" x1="20" y1="12" x2="44" y2="48" gradientUnits="userSpaceOnUse">
          <stop stopColor="#C4B5FD" />
          <stop offset="0.55" stopColor="#8B5CF6" />
          <stop offset="1" stopColor="#6D28D9" />
        </linearGradient>
      </defs>
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="17.25" fill="url(#droply-mark-bg)" />
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="17.25" stroke="#2C2748" strokeWidth="1.5" />
      <path
        d="M32 11.5c5.9 7.2 11.8 14 11.8 21.6C43.8 41.4 38.6 47.5 32 47.5s-11.8-6.1-11.8-14.4C20.2 25.5 26.1 18.7 32 11.5Z"
        stroke="url(#droply-mark-drop)"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path
        d="M32 26.2v15.2m0 0-5.4-5.4M32 41.4l5.4-5.4"
        stroke="#FFFFFF"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo({
  to = "/",
  className,
  markClassName,
  wordmarkClassName,
  showWordmark = true,
}: {
  to?: string;
  className?: string;
  markClassName?: string;
  wordmarkClassName?: string;
  showWordmark?: boolean;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "group inline-flex items-center gap-2.5 rounded-xl outline-none transition-opacity hover:opacity-95",
        className,
      )}
      aria-label="DROPly home"
    >
      <LogoMark className={markClassName} />
      {showWordmark && (
        <span
          className={cn(
            "font-display text-[1.22rem] font-semibold leading-none tracking-tight text-white",
            wordmarkClassName,
          )}
        >
          DROP<span className="text-violet-400">ly</span>
        </span>
      )}
    </Link>
  );
}
