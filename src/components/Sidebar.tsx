import {
  CircleHelp,
  FileClock,
  GitCompareArrows,
  ListChecks,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { ScramblerLogo } from "./ScramblerLogo";
import { ScramblerProgressLogo } from "./ScramblerProgressLogo";
import type { SectionId } from "../types";

interface SidebarProps {
  activeSection: SectionId;
  onSectionChange: (section: SectionId) => void;
  counts: Record<SectionId, number>;
  resolvedCount: number;
  totalCount: number;
}

const navigation: Array<{ id: SectionId; label: string; icon: LucideIcon }> = [
  { id: "requirements", label: "Requirements", icon: ListChecks },
  { id: "questions", label: "Open questions", icon: CircleHelp },
  { id: "conflicts", label: "Conflicts", icon: GitCompareArrows },
  { id: "history", label: "Decision history", icon: FileClock },
];

export function Sidebar({ activeSection, onSectionChange, counts, resolvedCount, totalCount }: SidebarProps) {
  return (
    <aside className="flex w-full min-w-0 shrink-0 flex-col border-b border-line bg-surface px-4 py-4 lg:min-h-screen lg:w-[244px] lg:border-b-0 lg:border-r lg:px-5 lg:py-6">
      <a
        href="#main-content"
        className="mb-5 flex w-fit items-center gap-3 rounded-lg text-ink-primary no-underline lg:mb-8"
      >
        <ScramblerLogo size={36} animated={false} showWordmark={false} />
        <span>
          <span className="block text-lg font-bold leading-tight tracking-[-0.04em]">Scrambler</span>
          <span className="block text-[11px] font-medium text-ink-secondary">Requirement workspace</span>
        </span>
      </a>

      <div className="mb-4 hidden rounded-xl border border-line bg-page px-3 py-3 lg:block">
        <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-secondary">Workspace</p>
        <p className="truncate text-sm font-semibold">Northstar storefront</p>
        <p className="mt-1 text-xs text-ink-secondary">Sample project</p>
      </div>

      <p className="mb-2 hidden px-2 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-secondary lg:block">
        Review
      </p>
      <nav aria-label="Project sections" className="app-scrollbar -mx-1 flex w-full min-w-0 max-w-full gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0">
        {navigation.map(({ id, label, icon: Icon }) => {
          const selected = activeSection === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSectionChange(id)}
              aria-current={selected ? "page" : undefined}
              className={`flex min-h-11 shrink-0 items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors lg:w-full ${
                selected
                  ? "bg-highlight text-accent-violet"
                  : "text-ink-secondary hover:bg-page hover:text-ink-primary"
              }`}
            >
              <Icon size={17} strokeWidth={2} aria-hidden="true" />
              <span className="whitespace-nowrap">{label}</span>
              <span
                className={`ml-auto min-w-6 rounded-md px-1.5 py-0.5 text-center text-[10px] font-semibold ${
                  selected ? "bg-surface text-accent-violet" : "bg-page text-ink-secondary"
                }`}
              >
                {counts[id]}
              </span>
            </button>
          );
        })}
      </nav>

      <ScramblerProgressLogo resolved={resolvedCount} total={totalCount} />

      <div className="mt-5 hidden rounded-xl border border-line bg-page p-3 lg:mt-auto lg:block">
        <span className="mb-2 inline-flex size-8 items-center justify-center rounded-lg bg-surface text-accent-indigo shadow-sm">
          <ShieldCheck size={16} aria-hidden="true" />
        </span>
        <p className="text-xs font-semibold">People make the decisions</p>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
          AI suggestions stay in review until someone confirms them.
        </p>
      </div>

      <div className="mt-3 hidden items-center gap-2 border-t border-line pt-4 lg:flex">
        <span className="grid size-8 place-items-center rounded-full bg-highlight text-xs font-bold text-accent-violet">S</span>
        <span className="min-w-0">
          <span className="block truncate text-xs font-semibold">Sample reviewer</span>
          <span className="block text-[10px] text-ink-secondary">Local preview</span>
        </span>
      </div>
    </aside>
  );
}
