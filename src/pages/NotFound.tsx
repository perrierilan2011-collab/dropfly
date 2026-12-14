import { Link, useLocation } from "react-router-dom";
import { ArrowLeft, ArrowRight, Compass, FileQuestion, Link2Off } from "lucide-react";
import { ShareShell } from "@/components/layout/ShareShell";
import { buttonClasses } from "@/components/ui/Button";

export function NotFoundView({
  title = "This page does not exist",
  description = "The page may have moved, the link may be mistyped, or a share may have been deleted by its owner.",
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-grid opacity-40 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />
      <div className="mx-auto w-full max-w-lg px-4 py-16 text-center sm:py-24">
        <p className="font-display text-[88px] font-semibold leading-none tracking-tighter text-gradient sm:text-[110px]">
          404
        </p>

        <div className="mx-auto mt-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-violet-500/25 bg-violet-500/10 text-violet-200">
          <FileQuestion className="h-5 w-5" />
        </div>

        <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-white">
          {title}
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted">{description}</p>

        <div className="mt-7 flex flex-col items-center justify-center gap-2 sm:flex-row">
          <Link to="/" className={buttonClasses({ variant: "primary", size: "md" })}>
            <ArrowLeft className="h-4 w-4" />
            Back to home
          </Link>
          <Link to="/login?next=/app/shares" className={buttonClasses({ variant: "secondary", size: "md" })}>
            Open dashboard
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mx-auto mt-9 grid max-w-md gap-2 text-left">
          {[
            {
              icon: Link2Off,
              text: "Check the link for typos — share links are case-sensitive in the slug.",
            },
            {
              icon: Compass,
              text: "Ask the sender whether the share was paused, expired or deleted.",
            },
          ].map((item) => (
            <div
              key={item.text}
              className="flex items-start gap-2.5 rounded-xl border border-ink-600/70 bg-ink-900/50 p-3"
            >
              <item.icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
              <p className="text-[11px] leading-relaxed text-muted">{item.text}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function NotFoundPage() {
  const location = useLocation();
  return (
    <ShareShell>
      <NotFoundView
        description={
          location.pathname.startsWith("/d/")
            ? "This share may have been deleted, or the link was mistyped. Ask the sender for a fresh link."
            : "The page may have moved or the address was mistyped."
        }
      />
    </ShareShell>
  );
}
