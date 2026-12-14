import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { PublicNav } from "./PublicLayout";

/** Minimal public shell used by download, expired, 404 and auth error pages. */
export function ShareShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <PublicNav compact />
      <main className="flex-1">{children}</main>
      <footer className="border-t border-ink-600/50 bg-ink-950">
        <div className="mx-auto flex w-full max-w-5xl flex-col items-center justify-between gap-3 px-4 py-6 text-[11px] text-muted sm:flex-row sm:px-6 lg:px-8">
          <p className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3 w-3 text-success" />
            No files stored on DROPly servers
          </p>
          <div className="flex items-center gap-4">
            <Link to="/" className="transition-colors hover:text-white">
              What is DROPly?
            </Link>
            <Link
              to="/login?next=/app"
              className="inline-flex items-center gap-1 transition-colors hover:text-white"
            >
              Share your own files
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
