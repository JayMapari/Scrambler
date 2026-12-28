import type { WorkspaceSnapshot } from "../types";
import { sampleDecisionHistory, sampleRequest, sampleRequirements } from "./sample";

/** Placeholder data source until a workspace API is available. */
const sampleWorkspace: WorkspaceSnapshot = {
  name: "Northstar storefront",
  request: sampleRequest,
  requirements: sampleRequirements,
  history: sampleDecisionHistory,
  isPlaceholder: true,
};

export function loadWorkspaceSnapshot(): WorkspaceSnapshot {
  return sampleWorkspace;
}
