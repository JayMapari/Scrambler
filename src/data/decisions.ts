import type { RequirementStatus } from "../types";

export type StatusDecision = "approve" | "reject" | "propose";

export interface StatusChange {
  requirementId: string;
  requirementTitle: string;
  oldStatus: RequirementStatus;
  newStatus: RequirementStatus;
  actionLabel: string;
}

export function statusAfterDecision(
  currentStatus: RequirementStatus,
  action: StatusDecision,
): RequirementStatus | null {
  if (action === "approve" && currentStatus === "Proposed") return "Confirmed";
  if (action === "reject" && currentStatus === "Proposed") return "Excluded";
  if (action === "propose" && ["Assumed", "Excluded", "Unmentioned"].includes(currentStatus)) {
    return "Proposed";
  }
  return null;
}

export function reverseStatusChange(change: StatusChange): StatusChange {
  return {
    ...change,
    oldStatus: change.newStatus,
    newStatus: change.oldStatus,
    actionLabel: `Undid ${change.actionLabel.toLocaleLowerCase()}`,
  };
}
