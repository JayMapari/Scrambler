export type RequirementStatus =
  | "Confirmed"
  | "Assumed"
  | "Proposed"
  | "Missing"
  | "Ambiguous"
  | "Conflicting"
  | "Excluded"
  | "Unmentioned";

export type SectionId = "requirements" | "questions" | "conflicts" | "history";

export interface SourceSentence {
  id: string;
  text: string;
}

export interface Requirement {
  id: string;
  title: string;
  status: RequirementStatus;
  sourceIds: string[];
  explanation: string;
  followUp: string;
}

export interface DecisionEvent {
  id: string;
  requirementTitle: string;
  action: string;
  detail: string;
  actor: string;
  when: string;
  sample?: boolean;
}
