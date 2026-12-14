import { Link } from "react-router-dom";
import { AlertCircle, ArrowRight, Copy, Terminal } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { buttonClasses } from "@/components/ui/Button";
import { setupIssues } from "@/lib/env";
import { copyText } from "@/lib/utils";

const envSnippet = `# .env (project root)
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_ANON_KEY
VITE_SIGNALING_URL=ws://localhost:8787`;

const serverSnippet = `# server/.env
PORT=8787
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_ANON_KEY=YOUR_ANON_KEY
ALLOWED_ORIGINS=http://localhost:5173`;

export function SetupRequired() {
  return (
    <div className="min-h-screen bg-ink-950 bg-grid [background-position:center]">
      <div className="mx-auto flex min-h-screen w-full max-w-3xl flex-col items-center justify-center px-4 py-16">
        <Logo className="mb-8" />
        <div className="w-full overflow-hidden rounded-3xl border border-ink-600 bg-ink-850/90 shadow-soft">
          <div className="border-b border-ink-600/70 p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-warning/25 bg-warning/10 text-warning">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-display text-xl font-semibold tracking-tight text-white">
                  DROPly needs configuration
                </h1>
                <p className="text-sm text-muted">
                  Add your Supabase project and signaling server URLs to run the app.
                </p>
              </div>
            </div>

            <ul className="mt-5 space-y-2">
              {setupIssues.map((issue) => (
                <li key={issue} className="flex gap-2 text-sm text-muted">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-warning" />
                  {issue}
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-6 p-6 sm:p-8">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-muted">
                  <Terminal className="h-3.5 w-3.5" /> Frontend
                </p>
                <button
                  type="button"
                  onClick={() => void copyText(envSnippet)}
                  className="inline-flex items-center gap-1.5 text-[11px] text-muted transition-colors hover:text-white"
                >
                  <Copy className="h-3 w-3" /> Copy
                </button>
              </div>
              <pre className="overflow-x-auto rounded-xl border border-ink-600 bg-ink-950 p-4 text-[12px] leading-relaxed text-violet-200/90">
                {envSnippet}
              </pre>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-muted">
                  <Terminal className="h-3.5 w-3.5" /> Signaling server
                </p>
                <button
                  type="button"
                  onClick={() => void copyText(serverSnippet)}
                  className="inline-flex items-center gap-1.5 text-[11px] text-muted transition-colors hover:text-white"
                >
                  <Copy className="h-3 w-3" /> Copy
                </button>
              </div>
              <pre className="overflow-x-auto rounded-xl border border-ink-600 bg-ink-950 p-4 text-[12px] leading-relaxed text-violet-200/90">
                {serverSnippet}
              </pre>
            </div>

            <div className="rounded-xl border border-violet-500/15 bg-violet-500/[0.05] p-4 text-sm leading-relaxed text-muted">
              <p className="font-medium text-white">Full setup checklist</p>
              <p className="mt-1">
                Follow <span className="font-mono text-violet-200">README.md</span> and the{" "}
                <span className="font-mono text-violet-200">docs/</span> folder: run the
                Supabase migration, enable Discord OAuth, configure the signaling server and
                restart the dev servers.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Link to="/" className={buttonClasses({ variant: "secondary" })}>
                Back to home
              </Link>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className={buttonClasses({ variant: "primary" })}
              >
                I&apos;ve configured .env — reload
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
        <p className="mt-6 text-xs text-muted/70">
          After changing .env, restart both the Vite dev server and the signaling server.
        </p>
      </div>
    </div>
  );
}

export default SetupRequired;
