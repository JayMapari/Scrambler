import type {
  Requirement,
  RequirementStatus,
  RequirementStatusFilter,
  SourceSentence,
} from "../types";

export function filterRequirements(
  requirements: Requirement[],
  statusFor: (requirement: Requirement) => RequirementStatus,
  statusFilter: RequirementStatusFilter,
  query: string,
  sourceSentences: SourceSentence[],
): Requirement[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const sourcesById = new Map(sourceSentences.map((sentence) => [sentence.id, sentence.text]));

  return requirements.filter((requirement) => {
    const status = statusFor(requirement);
    if (statusFilter !== "All" && status !== statusFilter) return false;
    if (!normalizedQuery) return true;

    const searchableText = [
      requirement.title,
      status,
      requirement.explanation,
      requirement.followUp,
      ...requirement.sourceIds.map((sourceId) => sourcesById.get(sourceId) ?? ""),
    ]
      .join(" ")
      .toLocaleLowerCase();

    return searchableText.includes(normalizedQuery);
  });
}
