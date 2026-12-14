import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, CalendarClock, Clock, ShieldCheck, Sparkles } from "lucide-react";
import { ShareShell } from "@/components/layout/ShareShell";
import { buttonClasses } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { LogoMark } from "@/components/ui/Logo";
import type { PublicShare } from "@/lib/database.types";
import { formatDateTime } from "@/lib/format";

export function ExpiredShareView({ share }: { share?: PublicShare | null }) {
  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-grid opacity-40 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />
      <div className="mx-auto w-full max-w-lg px-4 py-16 text-center sm:py-24">
        <LogoMark className="mx-auto h-11 w-11" />

        <div className="mx-auto mt-7 flex h-14 w-14 items-center justify-center rounded-2xl border border-ink-600 bg-ink-850 text-muted">
          <Clock className="h-6 w-6" />
        </div>

        <p className="mt-5 eyebrow">Link expired</p>
        <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-tight text-white">
          This share has expired
        </h1>
        <p className="mx-auto mt-3 max-w-sm text-sm leading-relaxed text-muted">
          {share?.name ? (
            <>
              <span className="text-white/90">“{share.name}”</span> is no longer available.
            </>
          ) : (
            "This share is no longer available."
          )}{" "}
          The sender set an expiration date, and it has passed.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Badge variant="neutral" className="gap-1.5">
            <CalendarClock className="h-3 w-3" />
            {share?.expires_at
              ? `Expired ${formatDateTime(share.expires_at)}`
              : "Expiry date passed"}
          </Badge>
          <Badge variant="neutral" className="gap-1.5">
            <ShieldCheck className="h-3 w-3" />
            Enforced by the server
          </Badge>
        </div>

        <div className="mx-auto mt-8 max-w-md rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 text-left">
          <p className="flex items-center gap-2 text-xs font-medium text-white">
            <Sparkles className="h-3.5 w-3.5 text-violet-300" />
            Need the files?
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            Ask the sender to create a fresh share link. Expiry dates can be changed by the owner
            from their dashboard, and an expired share can be made available again without
            re-uploading anything.
          </p>
        </div>

        <div className="mt-7 flex flex-col items-center justify-center gap-2 sm:flex-row">
          <Link to="/" className={buttonClasses({ variant: "primary", size: "md" })}>
            <ArrowLeft className="h-4 w-4" />
            Go to DROPly home
          </Link>
          <Link
            to="/login?next=/app/shares/new"
            className={buttonClasses({ variant: "secondary", size: "md" })}
          >
            Share your own files
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <p className="mt-6 text-[11px] text-muted/60">
          Old links cannot be redirected to new ones — always ask for the latest link.
        </p>
      </div>
    </div>
  );
}

export default function ExpiredSharePage() {
  return (
    <ShareShell>
      <ExpiredShareView />
    </ShareShell>
  );
}
