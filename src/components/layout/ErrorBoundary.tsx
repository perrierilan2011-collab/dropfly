import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Home, RotateCcw } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { buttonClasses } from "@/components/ui/Button";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[DROPly] Unhandled UI error", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-ink-950 px-6 py-16 text-center">
          <Logo className="mb-10" />
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-danger/25 bg-danger/10 text-danger">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-white">
            Something broke unexpectedly
          </h1>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
            The interface hit an unexpected error. Your files were never uploaded, and any
            active transfer has stopped safely. Reload to continue.
          </p>
          <pre className="mt-5 max-h-32 max-w-lg overflow-auto rounded-xl border border-ink-600 bg-ink-900 p-3 text-left text-[11px] text-muted">
            {this.state.error.message}
          </pre>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className={buttonClasses({ variant: "primary" })}
            >
              <RotateCcw className="h-4 w-4" />
              Reload DROPly
            </button>
            <a href="/" className={buttonClasses({ variant: "secondary" })}>
              <Home className="h-4 w-4" />
              Back home
            </a>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
