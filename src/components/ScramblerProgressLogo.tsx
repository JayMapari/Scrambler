import { ScramblerLogo } from "./ScramblerLogo";

interface ScramblerProgressLogoProps {
  resolved: number;
  total: number;
}

export function ScramblerProgressLogo({ resolved, total }: ScramblerProgressLogoProps) {
  const safeTotal = Math.max(0, total);
  const safeResolved = Math.min(Math.max(0, resolved), safeTotal);
  const percentage = safeTotal === 0 ? 0 : (safeResolved / safeTotal) * 100;

  return (
    <section aria-label="Requirement progress" className="mt-4 rounded-xl border border-line bg-page p-3">
      <div className="flex items-center gap-2.5">
        <ScramblerLogo size={26} animated={false} showWordmark={false} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-[10px] font-semibold text-ink-primary">Resolved</p>
            <p className="shrink-0 text-[10px] font-bold tabular-nums text-accent-violet">{safeResolved} of {safeTotal}</p>
          </div>
          <div
            role="progressbar"
            aria-label="Requirements resolved"
            aria-valuemin={0}
            aria-valuemax={safeTotal}
            aria-valuenow={safeResolved}
            aria-valuetext={`${safeResolved} of ${safeTotal} requirements resolved`}
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-highlight"
          >
            <span
              className="block h-full rounded-full bg-accent-violet transition-[width] duration-200"
              style={{ width: `${percentage}%` }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
