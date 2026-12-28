import type { ButtonHTMLAttributes } from "react";

type ActionButtonVariant = "primary" | "secondary" | "danger";
type ActionButtonSize = "compact" | "regular";

interface ActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ActionButtonVariant;
  buttonSize?: ActionButtonSize;
}

const variants: Record<ActionButtonVariant, string> = {
  primary: "bg-gradient-to-r from-button-start to-accent-indigo text-white shadow-sm hover:brightness-105 active:brightness-95",
  secondary: "border border-line bg-surface text-ink-secondary hover:bg-page hover:text-ink-primary",
  danger: "border border-status-conflicting/25 bg-status-conflicting-tint text-status-conflicting hover:brightness-95",
};

const sizes: Record<ActionButtonSize, string> = {
  compact: "min-h-9 px-3 text-xs",
  regular: "min-h-11 px-5 text-sm",
};

export function ActionButton({
  variant = "secondary",
  buttonSize = "compact",
  type = "button",
  className = "",
  ...props
}: ActionButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${sizes[buttonSize]} ${variants[variant]} ${className}`.trim()}
    />
  );
}
