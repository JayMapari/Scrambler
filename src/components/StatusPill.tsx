import { Check } from "lucide-react";
import type { RequirementStatus } from "../types";

const statusClasses: Record<RequirementStatus, string> = {
  Confirmed: "bg-status-confirmed-tint text-status-confirmed",
  Assumed: "bg-status-assumed-tint text-status-assumed",
  Proposed: "bg-status-proposed-tint text-status-proposed",
  Missing: "bg-status-missing-tint text-status-missing",
  Ambiguous: "bg-status-ambiguous-tint text-status-ambiguous",
  Conflicting: "bg-status-conflicting-tint text-status-conflicting",
  Excluded: "bg-status-excluded-tint text-status-excluded",
  Unmentioned: "bg-status-unmentioned-tint text-status-unmentioned",
};

interface StatusPillProps {
  status: RequirementStatus;
}

export function StatusPill({ status }: StatusPillProps) {
  return (
    <span
      className={`inline-flex min-h-6 shrink-0 items-center gap-1.5 rounded-full border border-current/15 px-2.5 py-1 text-[10px] font-semibold leading-none ${statusClasses[status]}`}
    >
      {status === "Confirmed" ? (
        <Check size={12} strokeWidth={2.5} aria-hidden="true" />
      ) : (
        <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      )}
      {status}
    </span>
  );
}
