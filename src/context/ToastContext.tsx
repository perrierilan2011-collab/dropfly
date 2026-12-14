import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

type ToastTone = "success" | "error" | "info" | "warning";

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  duration?: number;
}

interface ToastItem extends Required<Omit<ToastInput, "description">> {
  id: string;
  description?: string;
}

interface ToastContextValue {
  pushToast: (toast: ToastInput) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const tones: Record<
  ToastTone,
  { icon: typeof CheckCircle2; iconClass: string; border: string }
> = {
  success: {
    icon: CheckCircle2,
    iconClass: "text-success",
    border: "border-success/20",
  },
  error: {
    icon: XCircle,
    iconClass: "text-danger",
    border: "border-danger/20",
  },
  warning: {
    icon: AlertTriangle,
    iconClass: "text-warning",
    border: "border-warning/20",
  },
  info: {
    icon: Info,
    iconClass: "text-violet-300",
    border: "border-violet-500/20",
  },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, number>());
  const recent = useRef(new Map<string, number>());

  const dismissToast = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback(
    ({ title, description, tone = "info", duration }: ToastInput) => {
      // Suppress duplicate notices fired by reconnecting subsystems.
      const dedupeKey = `${tone}:${title}:${description ?? ""}`;
      const last = recent.current.get(dedupeKey) ?? 0;
      if (Date.now() - last < 4000) return "duplicate";
      recent.current.set(dedupeKey, Date.now());

      const id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;

      const toast: ToastItem = {
        id,
        title,
        description,
        tone,
        duration: duration ?? (tone === "error" ? 7000 : 4500),
      };

      setToasts((current) => [...current.slice(-3), toast]);

      const timer = window.setTimeout(() => {
        timers.current.delete(id);
        setToasts((current) => current.filter((item) => item.id !== id));
      }, toast.duration);
      timers.current.set(id, timer);

      if (recent.current.size > 40) recent.current.clear();
      return id;
    },
    [],
  );

  const value = useMemo(
    () => ({ pushToast, dismissToast }),
    [pushToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 z-[100] flex flex-col items-center gap-2 p-4 sm:inset-x-auto sm:right-4 sm:top-4 sm:items-end"
        role="region"
        aria-label="Notifications"
      >
        {toasts.map((toast) => {
          const toneInfo = tones[toast.tone];
          const Icon = toneInfo.icon;
          return (
            <div
              key={toast.id}
              role="status"
              className={cn(
                "pointer-events-auto flex w-full max-w-sm animate-fade-up items-start gap-3 rounded-xl border bg-ink-850/95 p-3.5 shadow-soft backdrop-blur-xl",
                toneInfo.border,
              )}
            >
              <Icon className={cn("mt-0.5 h-[18px] w-[18px] shrink-0", toneInfo.iconClass)} />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium leading-5 text-white">{toast.title}</p>
                {toast.description && (
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{toast.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-white/[0.06] hover:text-white"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider");
  return context;
}
