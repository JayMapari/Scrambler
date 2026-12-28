import { useMemo, useRef, useState } from "react";
import { ArrowRight, CheckCheck, CircleAlert, ListFilter, Undo2 } from "lucide-react";
import { ActionButton } from "./components/ActionButton";
import { ConflictResolutionPanel } from "./components/ConflictResolutionPanel";
import { DecisionHistoryPanel } from "./components/DecisionHistoryPanel";
import { RequirementPanel } from "./components/RequirementPanel";
import { RequestPanel } from "./components/RequestPanel";
import { SourceConnector } from "./components/SourceConnector";
import { WelcomeScreen } from "./components/WelcomeScreen";
import { Sidebar } from "./components/Sidebar";
import { reverseStatusChange, statusAfterDecision, type StatusChange } from "./data/decisions";
import { getClarificationFlow } from "./data/clarifications";
import { loadWorkspaceSnapshot } from "./data/workspaceRepository";
import type {
  DecisionEvent,
  Requirement,
  RequirementAction,
  RequirementStatus,
  RequirementStatusFilter,
  SectionId,
} from "./types";

const workspace = loadWorkspaceSnapshot();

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
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<RequirementStatusFilter>("All");
  const [activeRequirementId, setActiveRequirementId] = useState("launch-timing");
  const [expandedRequirementId, setExpandedRequirementId] = useState<string | null>("launch-timing");
  const [manualSourceId, setManualSourceId] = useState<string | null>(null);
  const [statusOverrides, setStatusOverrides] = useState<Record<string, RequirementStatus>>({});
  const [localEvents, setLocalEvents] = useState<DecisionEvent[]>([]);
  const [undoStack, setUndoStack] = useState<StatusChange[]>([]);
  const [clarificationId, setClarificationId] = useState<string | null>(null);
  const [conflictResolution, setConflictResolution] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const connectionContainerRef = useRef<HTMLDivElement>(null);

  const statusFor = (requirement: Requirement) => statusOverrides[requirement.id] ?? requirement.status;
  const allEvents = useMemo(() => [...localEvents, ...workspace.history], [localEvents]);

  const filteredRequirements = useMemo(() => {
    if (section === "questions") return workspace.requirements.filter((item) => isOpenQuestion(statusFor(item)));
    if (section === "conflicts") return workspace.requirements.filter((item) => statusFor(item) === "Conflicting");
    return workspace.requirements;
  }, [section, statusOverrides]);

  const activeRequirement = workspace.requirements.find((item) => item.id === activeRequirementId);
  const highlightedSourceIds = manualSourceId
    ? [manualSourceId]
    : activeRequirement?.sourceIds ?? [];
  const selectedSourceId = manualSourceId ?? activeRequirement?.sourceIds[0] ?? null;
  const sectionInfo = sectionText[section];
  const confirmedCount = workspace.requirements.filter((item) => statusFor(item) === "Confirmed").length;
  const resolvedCount = workspace.requirements.filter((item) => {
    const status = statusFor(item);
    return status === "Confirmed" || status === "Excluded";
  }).length;
  const openCount = workspace.requirements.filter((item) => isOpenQuestion(statusFor(item))).length;
  const conflictCount = workspace.requirements.filter((item) => statusFor(item) === "Conflicting").length;

  const counts: Record<SectionId, number> = {
    requirements: workspace.requirements.length,
    questions: openCount,
    conflicts: conflictCount,
    history: allEvents.length,
  };

  if (!workspaceOpen) {
    return (
      <WelcomeScreen
        onOpenWorkspace={() => {
          setWorkspaceOpen(true);
          setFeedback("");
        }}
        request={workspace.request}
        requirements={workspace.requirements}
      />
    );
  }

  function handleRequirementToggle(requirement: Requirement) {
    setActiveRequirementId(requirement.id);
    setManualSourceId(null);
    setExpandedRequirementId((current) => (current === requirement.id ? null : requirement.id));
  }

  function handleSelectSource(sourceId: string) {
    setManualSourceId(sourceId);
    const linkedRequirement = workspace.requirements.find((item) => item.sourceIds.includes(sourceId));
    if (linkedRequirement) {
      setActiveRequirementId(linkedRequirement.id);
      setExpandedRequirementId(linkedRequirement.id);
    }
  }

  function handleAction(requirement: Requirement, action: RequirementAction) {
    const currentStatus = statusFor(requirement);
    if (action === "source") {
      setClarificationId(null);
      if (requirement.sourceIds[0]) handleSelectSource(requirement.sourceIds[0]);
      else setFeedback("This sample item has no source sentence to highlight.");
      return;
    }

    if (action === "question") {
      setActiveRequirementId(requirement.id);
      setExpandedRequirementId(requirement.id);
      setManualSourceId(null);
      setClarificationId(requirement.id);
      return;
    }

    const nextStatus = statusAfterDecision(currentStatus, action);
    if (!nextStatus) {
      setFeedback(`This ${currentStatus.toLowerCase()} item must be Proposed before it can be approved or rejected.`);
      return;
    }

    const actionLabel = action === "approve" ? "Approved" : action === "reject" ? "Rejected" : "Proposed for review";
    const change: StatusChange = {
      requirementId: requirement.id,
      requirementTitle: requirement.title,
      oldStatus: currentStatus,
      newStatus: nextStatus,
      actionLabel,
    };
    const detail = action === "approve"
      ? "You recorded the client’s explicit approval in this local preview."
      : action === "reject"
        ? "You recorded the client’s rejection in this local preview. The item moved to Excluded."
        : currentStatus === "Assumed"
          ? "The assumption moved to Proposed. Client approval is still required."
          : "The item moved to Proposed for client review. It is not approved.";

    setStatusOverrides((current) => ({ ...current, [requirement.id]: nextStatus }));
    setUndoStack((current) => [...current, change]);
    setLocalEvents((current) => [
      {
        id: `${requirement.id}-${Date.now()}`,
        requirementTitle: requirement.title,
        action: actionLabel,
        detail,
        actor: "You · local preview",
        when: new Date().toLocaleString(),
        oldValue: currentStatus,
        newValue: nextStatus,
      },
      ...current,
    ]);
    setFeedback(`${actionLabel}: ${requirement.title} changed from ${currentStatus} to ${nextStatus} in the local preview.`);
  }

  function handleUndo() {
    const lastChange = undoStack.at(-1);
    if (!lastChange) return;

    const reversed = reverseStatusChange(lastChange);
    const requirement = workspace.requirements.find((item) => item.id === lastChange.requirementId);
    if (!requirement) return;

    setStatusOverrides((current) => {
      const next = { ...current };
      if (reversed.newStatus === requirement.status) delete next[requirement.id];
      else next[requirement.id] = reversed.newStatus;
      return next;
    });
    if (requirement.id === "launch-timing" && reversed.newStatus === "Conflicting") {
      setConflictResolution(null);
    }
    setUndoStack((current) => current.slice(0, -1));
    setLocalEvents((current) => [
      {
        id: `undo-${Date.now()}`,
        requirementTitle: requirement.title,
        action: reversed.actionLabel,
        detail: `Restored ${requirement.title} from ${reversed.oldStatus} to ${reversed.newStatus} in the local preview.`,
        actor: "You · local preview",
        when: new Date().toLocaleString(),
        oldValue: reversed.oldStatus,
        newValue: reversed.newStatus,
      },
      ...current,
    ]);
    setFeedback(`Undid the latest change for “${requirement.title}”.`);
  }

  function handleQuestionSave(requirement: Requirement, summary: string) {
    const currentStatus = statusFor(requirement);
    setLocalEvents((current) => [
      {
        id: `question-${requirement.id}-${Date.now()}`,
        requirementTitle: requirement.title,
        action: "Saved client question draft",
        detail: `${summary} Requirement status remains ${currentStatus}.`,
        actor: "You · local preview",
        when: new Date().toLocaleString(),
        oldValue: currentStatus,
        newValue: currentStatus,
      },
      ...current,
    ]);
    setClarificationId(null);
    setFeedback(`Saved a client question draft for “${requirement.title}”. The requirement remains ${currentStatus}.`);
  }

  function handleConflictResolution() {
    const requirement = workspace.requirements.find((item) => item.id === "launch-timing");
    if (!requirement || statusFor(requirement) !== "Conflicting") return;

    const resolution = "Move the launch until after the Monday content delivery.";
    const change: StatusChange = {
      requirementId: requirement.id,
      requirementTitle: requirement.title,
      oldStatus: "Conflicting",
      newStatus: "Confirmed",
      actionLabel: "Resolved conflict: launch after content delivery",
    };
    setStatusOverrides((current) => ({ ...current, [requirement.id]: "Confirmed" }));
    setUndoStack((current) => [...current, change]);
    setConflictResolution(resolution);
    setLocalEvents((current) => [
      {
        id: `conflict-resolution-${Date.now()}`,
        requirementTitle: requirement.title,
        action: change.actionLabel,
        detail: "You recorded the client’s explicit decision to move launch until after content delivery in this local preview.",
        actor: "You · local preview",
        when: new Date().toLocaleString(),
        oldValue: "Conflicting",
        newValue: "Confirmed",
      },
      ...current,
    ]);
    setClarificationId(null);
    setFeedback("Recorded the client’s schedule decision. The possible conflict is resolved in this local preview.");
  }

  return (
    <div className="min-h-screen bg-page font-interface text-ink-primary">
      <div className="mx-auto flex min-h-screen max-w-[1800px] flex-col lg:flex-row">
        <Sidebar
          activeSection={section}
          onSectionChange={(nextSection) => {
            setSection(nextSection);
            setClarificationId(null);
          }}
          counts={counts}
          resolvedCount={resolvedCount}
          totalCount={workspace.requirements.length}
        />

        <main id="main-content" className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-7 2xl:px-8">
          <header className="mb-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-medium text-ink-secondary">
                Workspace <span className="mx-1.5 text-line">/</span> {workspace.name}
              </p>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-violet/20 bg-highlight px-2.5 py-1.5 text-[10px] font-semibold text-accent-violet">
                <span className="size-1.5 rounded-full bg-accent-violet" aria-hidden="true" />
                {workspace.isPlaceholder ? "Sample workspace · placeholder data" : "Workspace"}
              </span>
            </div>

            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-accent-violet">Requirement review</p>
                <h1 className="text-[26px] font-bold leading-tight tracking-[-0.045em] sm:text-[30px]">{sectionInfo.title}</h1>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-secondary">{sectionInfo.description}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <ActionButton variant="secondary" onClick={handleUndo} disabled={undoStack.length === 0} aria-label="Undo the latest decision">
                  <Undo2 size={14} aria-hidden="true" />
                  Undo
                </ActionButton>
                <SummaryCard label="Tracked items" value={String(workspace.requirements.length)} icon="list" />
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

          <div ref={connectionContainerRef} className="relative pr-5 lg:pr-0">
            <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(260px,0.86fr)_minmax(350px,1.14fr)]">
              <RequestPanel
                sentences={workspace.request}
                highlightedSourceIds={highlightedSourceIds}
                onSelectSentence={handleSelectSource}
              />

              {section === "history" ? (
                <DecisionHistoryPanel events={allEvents} />
              ) : section === "conflicts" ? (
                <ConflictResolutionPanel
                  status={statusFor(workspace.requirements.find((item) => item.id === "launch-timing")!)}
                  sources={workspace.request.filter((sentence) =>
                    workspace.requirements.find((item) => item.id === "launch-timing")?.sourceIds.includes(sentence.id),
                  )}
                  resolution={conflictResolution}
                  clarificationFlow={getClarificationFlow("launch-timing")!}
                  clarificationOpen={clarificationId === "launch-timing"}
                  onResolve={handleConflictResolution}
                  onAskClient={() => setClarificationId("launch-timing")}
                  onQuestionSave={(summary) => {
                    const requirement = workspace.requirements.find((item) => item.id === "launch-timing");
                    if (requirement) handleQuestionSave(requirement, summary);
                  }}
                  onQuestionCancel={() => setClarificationId(null)}
                />
              ) : (
                <RequirementPanel
                  section={section}
                  requirements={filteredRequirements}
                  sourceSentences={workspace.request}
                  statusFor={statusFor}
                  expandedId={expandedRequirementId}
                  activeId={activeRequirementId}
                  searchQuery={searchQuery}
                  statusFilter={statusFilter}
                  clarificationId={clarificationId}
                  onSearchQueryChange={setSearchQuery}
                  onStatusFilterChange={setStatusFilter}
                  onToggle={handleRequirementToggle}
                  onAction={handleAction}
                  onQuestionSave={handleQuestionSave}
                  onQuestionCancel={() => setClarificationId(null)}
                />
              )}
            </div>
            <SourceConnector
              containerRef={connectionContainerRef}
              sourceId={selectedSourceId}
              requirementId={section === "history" ? null : activeRequirementId}
            />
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
