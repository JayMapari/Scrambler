import { describe, expect, it } from "vitest";
import { reverseStatusChange, statusAfterDecision } from "./decisions";

describe("requirement decisions", () => {
  it("only confirms a proposed item after an explicit approve action", () => {
    expect(statusAfterDecision("Proposed", "approve")).toBe("Confirmed");
    expect(statusAfterDecision("Assumed", "approve")).toBeNull();
    expect(statusAfterDecision("Unmentioned", "approve")).toBeNull();
  });

  it("rejects a proposal into the excluded state", () => {
    expect(statusAfterDecision("Proposed", "reject")).toBe("Excluded");
    expect(statusAfterDecision("Missing", "reject")).toBeNull();
  });

  it("moves assumptions and unmentioned items to Proposed for client review", () => {
    expect(statusAfterDecision("Assumed", "propose")).toBe("Proposed");
    expect(statusAfterDecision("Unmentioned", "propose")).toBe("Proposed");
    expect(statusAfterDecision("Excluded", "propose")).toBe("Proposed");
    expect(statusAfterDecision("Proposed", "propose")).toBeNull();
  });

  it("reverses a status transition for Undo", () => {
    const change = {
      requirementId: "temporary-content",
      requirementTitle: "Temporary content",
      oldStatus: "Proposed" as const,
      newStatus: "Confirmed" as const,
      actionLabel: "Approved",
    };
    expect(reverseStatusChange(change)).toMatchObject({
      oldStatus: "Confirmed",
      newStatus: "Proposed",
      actionLabel: "Undid approved",
    });
  });
});
