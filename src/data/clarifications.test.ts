import { describe, expect, it } from "vitest";
import { getClarificationFlow } from "./clarifications";

describe("clarification flows", () => {
  it("provides flows for each sample clarification item", () => {
    expect(getClarificationFlow("content-format")).toBeDefined();
    expect(getClarificationFlow("modern-definition")).toBeDefined();
    expect(getClarificationFlow("launch-timing")).toBeDefined();
  });

  it("routes each answer to a valid follow-up question", () => {
    for (const requirementId of ["content-format", "modern-definition", "launch-timing"]) {
      const flow = getClarificationFlow(requirementId);
      expect(flow).toBeDefined();
      if (!flow) continue;

      expect(flow.questions[flow.startQuestionId]).toBeDefined();
      for (const question of Object.values(flow.questions)) {
        for (const choice of question.choices) {
          if (choice.nextQuestionId) expect(flow.questions[choice.nextQuestionId]).toBeDefined();
        }
      }
    }
  });

  it("shows a different date follow-up for the Friday and Monday answers", () => {
    const flow = getClarificationFlow("launch-timing");
    expect(flow).toBeDefined();
    if (!flow) return;

    const firstQuestion = flow.questions[flow.startQuestionId];
    const friday = firstQuestion.choices.find((choice) => choice.id === "friday");
    const monday = firstQuestion.choices.find((choice) => choice.id === "monday");

    expect(friday?.nextQuestionId).not.toBe(monday?.nextQuestionId);
    expect(flow.questions[friday?.nextQuestionId ?? ""].prompt).toContain("temporary product content");
    expect(flow.questions[monday?.nextQuestionId ?? ""].prompt).toContain("launch move");
  });
});
