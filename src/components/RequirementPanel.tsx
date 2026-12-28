import { CircleHelp, Search, Sparkles } from "lucide-react";
import { filterRequirements } from "../data/filterRequirements";
import type {
  Requirement,
  RequirementAction,
  RequirementStatus,
  RequirementStatusFilter,
  SectionId,
  SourceSentence,
} from "../types";
import { EmptyState } from "./EmptyState";
import { RequirementRow } from "./RequirementRow";

interface RequirementPanelProps {
  section: SectionId;
  requirements: Requirement[];
  sourceSentences: SourceSentence[];
  statusFor: (requirement: Requirement) => RequirementStatus;
  expandedId: string | null;
  activeId: string | null;
  searchQuery: string;
  statusFilter: RequirementStatusFilter;
  clarificationId: string | null;
  onSearchQueryChange: (query: string) => void;
  onStatusFilterChange: (status: RequirementStatusFilter) => void;
  onToggle: (requirement: Requirement) => void;
  onAction: (requirement: Requirement, action: RequirementAction) => void;
  onQuestionSave: (requirement: Requirement, summary: string) => void;
  onQuestionCancel: () => void;
}

const sectionCopy: Record<SectionId, { title: string; description: string }> = {
  requirements: {
    title: "Structured requirements",
    description: "Review each item before it becomes part of the approved brief.",
  },
  questions: {
    title: "Open questions",
    description: "These details need a client answer or a reviewer decision.",
  },
  conflicts: {
    title: "Conflicts to resolve",
    description: "Review statements that cannot all be true at the same time.",
  },
  history: {
    title: "Decision history",
    description: "A sample trail of explicit reviewer actions in this preview.",
  },
};

const statusOptions: RequirementStatusFilter[] = [
  "All",
  "Confirmed",
  "Assumed",
  "Proposed",
  "Missing",
  "Ambiguous",
  "Conflicting",
  "Excluded",
  "Unmentioned",
];

export function RequirementPanel({
  section,
  requirements,
  sourceSentences,
  statusFor,
  expandedId,
  activeId,
  searchQuery,
  statusFilter,
  clarificationId,
  onSearchQueryChange,
  onStatusFilterChange,
  onToggle,
  onAction,
  onQuestionSave,
  onQuestionCancel,
}: RequirementPanelProps) {
  const copy = sectionCopy[section];
  const visibleRequirements = filterRequirements(requirements, statusFor, statusFilter, searchQuery, sourceSentences);
  const filtersActive = searchQuery.trim().length > 0 || statusFilter !== "All";

  return (
    <section aria-labelledby="requirements-heading" className="min-w-0 rounded-xl border border-line bg-surface shadow-soft">
      <div className="flex flex-col gap-4 border-b border-line px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <h2 id="requirements-heading" className="text-base font-bold tracking-[-0.025em]">{copy.title}</h2>
            <span className="rounded-md bg-page px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
              {visibleRequirements.length}{visibleRequirements.length !== requirements.length ? ` / ${requirements.length}` : ""}
            </span>
          </div>
          <p className="max-w-lg text-xs leading-relaxed text-ink-secondary">{copy.description}</p>
        </div>
        <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[10px] font-semibold text-ink-secondary">
          <Sparkles size={12} className="text-accent-violet" aria-hidden="true" />
          AI suggestions need review
        </span>
      </div>

      <div className="grid gap-2 border-b border-line px-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-4">
        <label className="relative block min-w-0">
          <span className="sr-only">Search requirements and client request</span>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-secondary" aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.currentTarget.value)}
            placeholder="Search requirements or request"
            className="min-h-10 w-full rounded-lg border border-line bg-surface py-2 pl-9 pr-3 text-xs text-ink-primary outline-none placeholder:text-ink-secondary/75 focus-visible:border-accent-violet focus-visible:ring-2 focus-visible:ring-accent-violet/15"
          />
        </label>
        <label className="flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-xs text-ink-secondary focus-within:border-accent-violet focus-within:ring-2 focus-within:ring-accent-violet/15">
          <span className="shrink-0">Status</span>
          <select
            aria-label="Filter requirements by status"
            value={statusFilter}
            onChange={(event) => onStatusFilterChange(event.currentTarget.value as RequirementStatusFilter)}
            className="min-w-0 bg-transparent py-2 font-semibold text-ink-primary outline-none"
          >
            {statusOptions.map((status) => <option key={status} value={status}>{status === "All" ? "All statuses" : status}</option>)}
          </select>
        </label>
      </div>

      <div data-requirements-scroll className="app-scrollbar max-h-[calc(100vh-330px)] min-h-[340px] space-y-2 overflow-y-auto p-3 sm:p-4">
        {visibleRequirements.length === 0 ? (
          <EmptyState
            icon={filtersActive ? Search : CircleHelp}
            title={filtersActive ? "No matching requirements" : "Nothing to review here"}
            description={filtersActive
              ? "Try another search or status filter."
              : "There are no sample items in this section."}
            action={filtersActive ? {
              label: "Clear filters",
              onClick: () => {
                onSearchQueryChange("");
                onStatusFilterChange("All");
              },
            } : undefined}
          />
        ) : (
          visibleRequirements.map((requirement, index) => (
            <RequirementRow
              key={requirement.id}
              requirement={requirement}
              status={statusFor(requirement)}
              ordinal={index + 1}
              expanded={expandedId === requirement.id}
              active={activeId === requirement.id}
              clarificationOpen={clarificationId === requirement.id}
              onToggle={() => onToggle(requirement)}
              onAction={(action) => onAction(requirement, action)}
              onQuestionSave={(summary) => onQuestionSave(requirement, summary)}
              onQuestionCancel={onQuestionCancel}
            />
          ))
        )}
      </div>
    </section>
  );
}
