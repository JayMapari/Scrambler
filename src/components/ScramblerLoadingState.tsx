import { ScramblerLogo } from "./ScramblerLogo";

interface ScramblerLoadingStateProps {
  message?: string;
}

export function ScramblerLoadingState({
  message = "Preparing your workspace…",
}: ScramblerLoadingStateProps) {
  return (
    <div className="grid min-h-64 place-items-center rounded-xl border border-line bg-surface p-8 text-center shadow-soft" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4">
        <ScramblerLogo size={72} animated />
        <p className="text-sm font-medium text-ink-secondary">{message}</p>
      </div>
    </div>
  );
}
