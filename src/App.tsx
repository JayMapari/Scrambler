import { useMemo, useState } from "react";
import { ArrowRight, CheckCheck, CircleAlert, ListFilter } from "lucide-react";
import { DecisionHistoryPanel } from "./components/DecisionHistoryPanel";
import { RequirementPanel } from "./components/RequirementPanel";
import { RequestPanel } from "./components/RequestPanel";
import { WelcomeScreen } from "./components/WelcomeScreen";
import { Sidebar } from "./components/Sidebar";
import { sampleDecisionHistory, sampleRequest, sampleRequirements } from "./data/sample";
import type { DecisionEvent, Requirement, RequirementStatus, SectionId } from "./types";

type ActionKind = "confirm" | "propose" | "question" | "source";

const sectionText: Record<SectionId, { title: string; description: string }> = {
  requirements: {
    title: "Requirements",
    description: "Review what the client asked for, resolve gaps, and confirm the scope together.",
  },
  questions: {
    title: "Open questions",
    description: "Find the details that need an answer before the project brief is ready.",
  },
  conflicts: {
    title: "Conflicts",
    description: "Resolve dates and statements that may not fit together.",
  },
  history: {
    title: "Decision history",
    description: "Keep reviewer actions and client decisions easy to trace.",
  },
};

function isOpenQuestion(status: RequirementStatus) {
  return status === "Missing" || status === "Ambiguous" || status === "Conflicting";
}

function App() {
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [section, setSection] = useState<SectionId>("requirements");
  const [activeRequirementId, setActiveRequirementId] = useState("launch-timing");
  const [expandedRequirementId, setExpandedRequirementId] = useState<string | null>("launch-timing");
  const [manualSourceId, setManualSourceId] = useState<string | null>(null);
  const [statusOverrides, setStatusOverrides] = useState<Record<string, RequirementStatus>>({});
  const [localEvents, setLocalEvents] = useState<DecisionEvent[]>([]);
  const [feedback, setFeedback] = useState("");

  const statusFor = (requirement: Requirement) => statusOverrides[requirement.id] ?? requirement.status;
  const allEvents = useMemo(() => [...localEvents, ...sampleDecisionHistory], [localEvents]);

  const filteredRequirements = useMemo(() => {
    if (section === "questions") return sampleRequirements.filter((item) => isOpenQuestion(statusFor(item)));
    if (section === "conflicts") return sampleRequirements.filter((item) => statusFor(item) === "Conflicting");
    return sampleRequirements;
  }, [section, statusOverrides]);

  const activeRequirement = sampleRequirements.find((item) => item.id === activeRequirementId);
  const highlightedSourceIds = manualSourceId
    ? [manualSourceId]
    : activeRequirement?.sourceIds ?? [];
  const sectionInfo = sectionText[section];
  const confirmedCount = sampleRequirements.filter((item) => statusFor(item) === "Confirmed").length;
  const openCount = sampleRequirements.filter((item) => isOpenQuestion(statusFor(item))).length;
  const conflictCount = sampleRequirements.filter((item) => statusFor(item) === "Conflicting").length;

  const counts: Record<SectionId, number> = {
    requirements: sampleRequirements.length,
    questions: openCount,
    conflicts: conflictCount,
    history: allEvents.length,
  };

  if (!workspaceOpen) {
    return <WelcomeScreen onOpenWorkspace={() => setWorkspaceOpen(true)} />;
  }

  function handleRequirementToggle(requirement: Requirement) {
    setActiveRequirementId(requirement.id);
    setManualSourceId(null);
    setExpandedRequirementId((current) => (current === requirement.id ? null : requirement.id));
  }

  function handleSelectSource(sourceId: string) {
    setManualSourceId(sourceId);
    const linkedRequirement = sampleRequirements.find((item) => item.sourceIds.includes(sourceId));
    if (linkedRequirement) {
      setActiveRequirementId(linkedRequirement.id);
      setExpandedRequirementId(linkedRequirement.id);
    }
  }

  function handleAction(requirement: Requirement, action: ActionKind) {
    const currentStatus = statusFor(requirement);
    if (action === "source") {
      if (requirement.sourceIds[0]) handleSelectSource(requirement.sourceIds[0]);
      else setFeedback("This sample item has no source sentence to highlight.");
      return;
    }

    if (action === "question") {
      setFeedback(`A client question for “${requirement.title}” is drafted in this local preview only.`);
      return;
    }

    const nextStatus: RequirementStatus = action === "confirm" ? "Confirmed" : "Proposed";
    const verb = action === "confirm" ? "Confirmed" : "Proposed for review";
    setStatusOverrides((current) => ({ ...current, [requirement.id]: nextStatus }));
    setLocalEvents((current) => [
      {
        id: `${requirement.id}-${Date.now()}`,
        requirementTitle: requirement.title,
        action: verb,
        detail:
          action === "confirm"
            ? `A reviewer explicitly changed this item from ${currentStatus} to Confirmed in the local preview.`
            : `A reviewer explicitly moved this item from ${currentStatus} to Proposed. Client approval is still required.`,
        actor: "You · local preview",
        when: "Just now",
      },
      ...current,
    ]);
    setFeedback(
      action === "confirm"
        ? "Confirmed after your click in this local preview. No server or API was updated."
        : "Moved to Proposed after your click. It still needs explicit client approval.",
    );
  }

  return (
    <div className="min-h-screen bg-page font-interface text-ink-primary">
      <div className="mx-auto flex min-h-screen max-w-[1800px] flex-col lg:flex-row">
        <Sidebar activeSection={section} onSectionChange={setSection} counts={counts} />

        <main id="main-content" className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-7 2xl:px-8">
          <header className="mb-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-medium text-ink-secondary">
                Workspace <span className="mx-1.5 text-line">/</span> Northstar storefront
              </p>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-violet/20 bg-highlight px-2.5 py-1.5 text-[10px] font-semibold text-accent-violet">
                <span className="size-1.5 rounded-full bg-accent-violet" aria-hidden="true" />
                Sample workspace · no backend connected
              </span>
            </div>

            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-accent-violet">Requirement review</p>
                <h1 className="text-[26px] font-bold leading-tight tracking-[-0.045em] sm:text-[30px]">{sectionInfo.title}</h1>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-secondary">{sectionInfo.description}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <SummaryCard label="Tracked items" value={String(sampleRequirements.length)} icon="list" />
                <SummaryCard label="Need review" value={String(openCount)} icon="alert" />
                <SummaryCard label="Confirmed" value={String(confirmedCount)} icon="check" />
              </div>
            </div>
          </header>

          {feedback && (
            <div role="status" aria-live="polite" className="mb-4 flex items-start gap-2 rounded-lg border border-accent-violet/20 bg-highlight/60 px-3 py-2.5 text-xs text-ink-primary">
              <CircleAlert size={15} className="mt-0.5 shrink-0 text-accent-violet" aria-hidden="true" />
              <span>{feedback}</span>
              <button
                type="button"
                onClick={() => setFeedback("")}
                className="ml-auto rounded px-1 text-accent-violet hover:bg-surface"
                aria-label="Dismiss message"
              >
                ×
              </button>
            </div>
          )}

          <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(260px,0.86fr)_minmax(350px,1.14fr)]">
            <RequestPanel
              sentences={sampleRequest}
              highlightedSourceIds={highlightedSourceIds}
              onSelectSentence={handleSelectSource}
            />

            {section === "history" ? (
              <DecisionHistoryPanel events={allEvents} />
            ) : (
              <RequirementPanel
                section={section}
                requirements={filteredRequirements}
                statusFor={statusFor}
                expandedId={expandedRequirementId}
                activeId={activeRequirementId}
                onToggle={handleRequirementToggle}
                onAction={handleAction}
              />
            )}
          </div>

          <footer className="mt-5 flex flex-col gap-2 border-t border-line px-1 pt-4 text-[11px] text-ink-secondary sm:flex-row sm:items-center sm:justify-between">
            <p className="inline-flex items-center gap-1.5">
              <CheckCheck size={14} className="text-accent-indigo" aria-hidden="true" />
              Assumptions stay separate until a person confirms them.
            </p>
            <p className="inline-flex items-center gap-1.5">
              Prototype UI <ArrowRight size={12} aria-hidden="true" /> typed sample data only
            </p>
          </footer>
        </main>
      </div>
    </div>
  );
}

interface SummaryCardProps {
  label: string;
  value: string;
  icon: "list" | "alert" | "check";
}

function SummaryCard({ label, value, icon }: SummaryCardProps) {
  return (
    <div className="flex min-w-[112px] items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 shadow-sm">
      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-page text-accent-indigo">
        {icon === "list" && <ListFilter size={14} aria-hidden="true" />}
        {icon === "alert" && <CircleAlert size={14} aria-hidden="true" />}
        {icon === "check" && <CheckCheck size={14} aria-hidden="true" />}
      </span>
      <span>
        <span className="block text-sm font-bold leading-none">{value}</span>
        <span className="mt-1 block whitespace-nowrap text-[9px] font-medium text-ink-secondary">{label}</span>
      </span>
    </div>
  );
}

export default App;
