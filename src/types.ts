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

export type RequirementStatusFilter = "All" | RequirementStatus;
export type RequirementAction = "approve" | "reject" | "propose" | "question" | "source";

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
  oldValue?: RequirementStatus;
  newValue?: RequirementStatus;
  sample?: boolean;
}

export interface WorkspaceSnapshot {
  name: string;
  request: SourceSentence[];
  requirements: Requirement[];
  history: DecisionEvent[];
  isPlaceholder: boolean;
}
