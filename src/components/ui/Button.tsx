import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "subtle"
  | "danger"
  | "success";

export type ButtonSize = "sm" | "md" | "lg" | "icon" | "icon-sm";

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "border border-violet-400/40 bg-violet-500 text-white shadow-[0_10px_32px_-12px_rgba(139,92,246,0.75)] hover:bg-violet-400 active:bg-violet-500",
  secondary:
    "border border-ink-600 bg-ink-800 text-white hover:border-ink-500 hover:bg-ink-700 active:bg-ink-800",
  outline:
    "border border-ink-600 bg-transparent text-white hover:border-ink-500 hover:bg-white/[0.04]",
  ghost: "border border-transparent text-muted hover:bg-white/[0.05] hover:text-white",
  subtle:
    "border border-violet-500/25 bg-violet-500/10 text-violet-200 hover:bg-violet-500/15 hover:text-white",
  danger:
    "border border-danger/25 bg-danger/10 text-danger hover:border-danger/40 hover:bg-danger/15",
  success:
    "border border-success/25 bg-success/10 text-success hover:border-success/40 hover:bg-success/15",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 rounded-lg px-3 text-xs",
  md: "h-10 gap-2 rounded-xl px-4 text-sm",
  lg: "h-12 gap-2 rounded-xl px-5 text-[15px]",
  icon: "h-9 w-9 rounded-lg p-0",
  "icon-sm": "h-8 w-8 rounded-lg p-0",
};

export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}): string {
  return cn(
    "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium transition-all duration-200 ease-smooth",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950",
    "disabled:pointer-events-none disabled:opacity-45",
    variantClasses[variant],
    sizeClasses[size],
    className,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "primary",
    size = "md",
    loading = false,
    leftIcon,
    rightIcon,
    className,
    children,
    disabled,
    type = "button",
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClasses({ variant, size, className })}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        leftIcon
      )}
      {children}
      {!loading && rightIcon}
    </button>
  );
});
