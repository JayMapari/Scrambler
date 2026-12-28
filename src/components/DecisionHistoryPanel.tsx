import { ArrowRight, Check, Clock3, History, Undo2, X } from "lucide-react";
import type { DecisionEvent } from "../types";
import { EmptyState } from "./EmptyState";
import { StatusPill } from "./StatusPill";

interface DecisionHistoryPanelProps {
  events: DecisionEvent[];
}

export function DecisionHistoryPanel({ events }: DecisionHistoryPanelProps) {
  return (
    <section aria-labelledby="decision-history-heading" className="min-w-0 rounded-xl border border-line bg-surface shadow-soft">
      <div className="border-b border-line px-4 py-4 sm:px-5">
        <div className="mb-1 flex items-center gap-2">
          <h2 id="decision-history-heading" className="text-base font-bold tracking-[-0.025em]">Decision history</h2>
          <span className="rounded-md bg-page px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">{events.length}</span>
        </div>
        <p className="text-xs text-ink-secondary">Explicit actions appear here in the local sample.</p>
      </div>

      <div className="p-4 sm:p-5">
        <div className="mb-4 rounded-lg border border-status-proposed bg-status-proposed-tint px-3 py-3">
          <p className="text-xs font-semibold text-status-proposed">Sample history only</p>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
            These entries are local demo data. No decisions are saved to a server.
          </p>
        </div>

        {events.length === 0 ? (
          <EmptyState
            icon={History}
            title="No decisions in this preview"
            description="Review an item and record an explicit action to add an entry."
          />
        ) : (
          <ol className="space-y-3">
            {events.map((event, index) => (
              <li key={event.id} className="relative flex gap-3 rounded-lg border border-line bg-surface p-3">
                <span className={`relative mt-0.5 grid size-8 shrink-0 place-items-center rounded-full ${event.action.toLowerCase().includes("reject") ? "bg-status-conflicting-tint text-status-conflicting" : "bg-status-confirmed-tint text-status-confirmed"}`}>
                  {event.action.toLowerCase().includes("reject") ? (
                    <X size={15} aria-hidden="true" />
                  ) : event.action.toLowerCase().includes("undo") ? (
                    <Undo2 size={15} aria-hidden="true" />
                  ) : (
                    <Check size={15} aria-hidden="true" />
                  )}
                  {index < events.length - 1 && <span className="absolute left-1/2 top-8 h-4 w-px bg-line" aria-hidden="true" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-ink-primary">{event.action}</p>
                    {event.sample && <span className="rounded-full bg-page px-2 py-0.5 text-[9px] font-semibold text-ink-secondary">DEMO</span>}
                  </div>
                  <p className="mt-1 text-xs text-ink-secondary">{event.requirementTitle}</p>
                  {event.oldValue && event.newValue && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label={`Status changed from ${event.oldValue} to ${event.newValue}`}>
                      <StatusPill status={event.oldValue} />
                      <ArrowRight size={13} className="text-ink-secondary" aria-hidden="true" />
                      <StatusPill status={event.newValue} />
                    </div>
                  )}
                  <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary">{event.detail}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-ink-secondary">
                    <span className="inline-flex items-center gap-1"><Clock3 size={11} aria-hidden="true" />{event.when}</span>
                    <span>{event.actor}</span>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
