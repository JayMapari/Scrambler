import type { ReactNode } from "react";
import { ArrowRight, CircleHelp, ListChecks, ShieldCheck } from "lucide-react";
import { ScramblerLogo } from "./ScramblerLogo";

interface WelcomeScreenProps {
  onOpenWorkspace: () => void;
}

export function WelcomeScreen({ onOpenWorkspace }: WelcomeScreenProps) {
  return (
    <div className="min-h-screen bg-page font-interface text-ink-primary">
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-5 sm:px-8">
        <header className="flex items-center justify-between py-5 sm:py-7">
          <ScramblerLogo size={44} animated />
          <span className="rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] font-medium text-ink-secondary">
            Frontend preview
          </span>
        </header>

        <main className="flex flex-1 items-center py-8 sm:py-12">
          <section className="grid w-full overflow-hidden rounded-2xl border border-line bg-surface shadow-soft lg:grid-cols-[1.08fr_0.92fr]">
            <div className="flex flex-col items-start justify-center p-6 sm:p-10 lg:p-12">
              <span className="mb-5 rounded-full bg-highlight px-3 py-1.5 text-xs font-semibold text-accent-violet">
                From first request to shared clarity
              </span>
              <h1 className="max-w-xl text-3xl font-bold leading-[1.12] tracking-[-0.05em] sm:text-4xl">
                Turn vague requests into clear requirements.
              </h1>
              <p className="mt-4 max-w-lg text-sm leading-6 text-ink-secondary sm:text-base">
                Organize what the client said, surface unanswered questions, and keep every decision visible for review.
              </p>

              <button
                type="button"
                onClick={onOpenWorkspace}
                className="mt-7 inline-flex min-h-11 items-center gap-2 rounded-lg bg-gradient-to-r from-button-start to-accent-indigo px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-105"
              >
                Open sample workspace
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              <p className="mt-3 text-xs text-ink-secondary">
                This preview uses sample data. No sign-in or server connection is required.
              </p>
            </div>

            <div className="border-t border-line bg-page p-4 sm:p-7 lg:border-l lg:border-t-0 lg:p-9">
              <div className="rounded-xl border border-line bg-surface p-4 shadow-sm sm:p-5">
                <div className="mb-4 flex items-center justify-between gap-3 border-b border-line pb-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.13em] text-accent-violet">Northstar storefront</p>
                    <h2 className="mt-1 text-sm font-bold">Requirement review</h2>
                  </div>
                  <span className="rounded-full bg-status-proposed-tint px-2.5 py-1 text-[10px] font-semibold text-status-proposed">
                    Sample
                  </span>
                </div>

                <blockquote className="rounded-lg border-l-[3px] border-accent-violet bg-highlight/60 px-3 py-3 font-client text-sm leading-6 text-ink-primary">
                  “We want the new storefront ready soon, and customers should be able to find products quickly.”
                </blockquote>

                <div className="mt-4 space-y-2">
                  <PreviewRow icon={<ListChecks size={15} aria-hidden="true" />} title="Product search" status="Proposed" tone="proposed" />
                  <PreviewRow icon={<CircleHelp size={15} aria-hidden="true" />} title="Target launch date" status="Needs an answer" tone="missing" />
                </div>
                <div className="mt-4 flex items-start gap-2 rounded-lg bg-page px-3 py-2.5 text-[11px] leading-5 text-ink-secondary">
                  <ShieldCheck size={15} className="mt-0.5 shrink-0 text-accent-indigo" aria-hidden="true" />
                  Suggestions stay unconfirmed until a person takes action.
                </div>
              </div>
            </div>
          </section>
        </main>

        <footer className="py-4 text-center text-[11px] text-ink-secondary sm:py-5">
          Scrambler · Making project scope easier to agree on
        </footer>
      </div>
    </div>
  );
}

function PreviewRow({
  icon,
  title,
  status,
  tone,
}: {
  icon: ReactNode;
  title: string;
  status: string;
  tone: "proposed" | "missing";
}) {
  return (
    <div className="flex min-h-11 items-center gap-2.5 rounded-lg border border-line px-3 py-2">
      <span className="text-accent-indigo">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-xs font-semibold">{title}</span>
      <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${tone === "proposed" ? "bg-status-proposed-tint text-status-proposed" : "bg-status-missing-tint text-status-missing"}`}>
        {status}
      </span>
    </div>
  );
}
