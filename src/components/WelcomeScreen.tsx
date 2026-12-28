import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowRight, ListChecks, ShieldCheck } from "lucide-react";
import type { Requirement, RequirementStatus, SourceSentence } from "../types";
import { ActionButton } from "./ActionButton";
import { RequirementFlightAnimation, type FlightSentence } from "./RequirementFlightAnimation";
import { ScramblerLogo } from "./ScramblerLogo";
import { StatusPill } from "./StatusPill";

interface WelcomeScreenProps {
  onOpenWorkspace: () => void;
  request: SourceSentence[];
  requirements: Requirement[];
}

const previewRequirementIds = ["product-browsing", "launch-timing", "online-payments"];

export function WelcomeScreen({ onOpenWorkspace, request, requirements }: WelcomeScreenProps) {
  const [analysisActive, setAnalysisActive] = useState(false);
  const analysisContainerRef = useRef<HTMLDivElement>(null);
  const previewRequirements = useMemo(
    () => previewRequirementIds.map((id) => requirements.find((requirement) => requirement.id === id)).filter((requirement): requirement is Requirement => requirement !== undefined),
    [requirements],
  );
  const analysisSentences = useMemo<FlightSentence[]>(() => request.flatMap((sentence) => {
    const target = requirements.find((requirement) =>
      previewRequirementIds.includes(requirement.id) && requirement.sourceIds.includes(sentence.id),
    );
    return target ? [{ sourceId: sentence.id, requirementId: target.id, text: sentence.text }] : [];
  }), [request, requirements]);
  const finishAnalysis = useCallback(() => onOpenWorkspace(), [onOpenWorkspace]);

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

              <ActionButton
                variant="primary"
                buttonSize="regular"
                onClick={() => setAnalysisActive(true)}
                disabled={analysisActive}
                className="mt-7"
              >
                {analysisActive ? "Analyzing sample…" : "Analyze sample request"}
                <ArrowRight size={16} aria-hidden="true" />
              </ActionButton>
              <p className="mt-3 text-xs text-ink-secondary">
                This preview uses sample data. No sign-in or server connection is required.
              </p>
            </div>

            <div ref={analysisContainerRef} className="relative border-t border-line bg-page p-4 sm:p-7 lg:border-l lg:border-t-0 lg:p-9">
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
                  “{request.map((sentence, index) => (
                    <span key={sentence.id} data-source-id={sentence.id}>
                      {index > 0 ? " " : ""}{sentence.text}
                    </span>
                  ))}”
                </blockquote>

                <div className="mt-4 space-y-2">
                  {previewRequirements.map((requirement) => (
                    <PreviewRow
                      key={requirement.id}
                      requirementId={requirement.id}
                      icon={requirement.status === "Conflicting"
                        ? <AlertTriangle size={15} aria-hidden="true" />
                        : requirement.status === "Excluded"
                          ? <ShieldCheck size={15} aria-hidden="true" />
                          : <ListChecks size={15} aria-hidden="true" />}
                      title={requirement.status === "Conflicting" ? "Launch and content dates" : requirement.title}
                      status={requirement.status}
                    />
                  ))}
                </div>
                <div className="mt-4 flex items-start gap-2 rounded-lg bg-page px-3 py-2.5 text-[11px] leading-5 text-ink-secondary">
                  <ShieldCheck size={15} className="mt-0.5 shrink-0 text-accent-indigo" aria-hidden="true" />
                  Suggestions stay unconfirmed until a person takes action.
                </div>
              </div>
              <RequirementFlightAnimation
                active={analysisActive}
                containerRef={analysisContainerRef}
                sentences={analysisSentences}
                onComplete={finishAnalysis}
              />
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
  requirementId,
  icon,
  title,
  status,
}: {
  requirementId: string;
  icon: ReactNode;
  title: string;
  status: RequirementStatus;
}) {
  return (
    <div data-requirement-id={requirementId} className="flex min-h-11 items-center gap-2.5 rounded-lg border border-line px-3 py-2">
      <span className="text-accent-indigo">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-xs font-semibold">{title}</span>
      <StatusPill status={status} />
    </div>
  );
}
