import type { DecisionEvent, Requirement, SourceSentence } from "../types";

export const sampleRequest: SourceSentence[] = [
  {
    id: "request-1",
    text: "Build a modern e-commerce website with product browsing and user accounts.",
  },
  {
    id: "request-2",
    text: "The website must be ready by Friday.",
  },
  {
    id: "request-3",
    text: "We will provide product descriptions and images next Monday.",
  },
  {
    id: "request-4",
    text: "Do not include online payments in the first version.",
  },
];

export const sampleRequirements: Requirement[] = [
  {
    id: "product-browsing",
    title: "Product browsing",
    status: "Confirmed",
    sourceIds: ["request-1"],
    explanation: "The client directly asked for product browsing in the original request.",
    followUp: "Keep the first release focused on browsing the available products.",
  },
  {
    id: "customer-accounts",
    title: "Customer accounts",
    status: "Confirmed",
    sourceIds: ["request-1"],
    explanation: "User accounts are directly included in the client request.",
    followUp: "Account details and sign-in rules still need to be clarified.",
  },
  {
    id: "content-upload-owner",
    title: "The project team uploads the product content",
    status: "Assumed",
    sourceIds: ["request-3"],
    explanation: "The client says they will provide content, but does not say who will upload it.",
    followUp: "This remains an assumption until a reviewer confirms it or asks the client.",
  },
  {
    id: "temporary-content",
    title: "Use temporary content while final content is prepared",
    status: "Proposed",
    sourceIds: ["request-2", "request-3"],
    explanation: "A temporary catalog could help the team review the Friday deadline. It is a suggestion, not an approved requirement.",
    followUp: "A project reviewer can propose this to the client for approval.",
  },
  {
    id: "content-format",
    title: "Confirm product content owner and file format",
    status: "Missing",
    sourceIds: ["request-3"],
    explanation: "The request names product descriptions and images, but gives no file format or upload owner.",
    followUp: "Ask who will deliver the files, in which format, and who will upload them.",
  },
  {
    id: "modern-definition",
    title: "Clarify what “modern” means for this website",
    status: "Ambiguous",
    sourceIds: ["request-1"],
    explanation: "“Modern” can describe different visual styles and product capabilities.",
    followUp: "Ask for examples or a short list of visual expectations.",
  },
  {
    id: "launch-timing",
    title: "Resolve the Friday launch and Monday content dates",
    status: "Conflicting",
    sourceIds: ["request-2", "request-3"],
    explanation: "The stated launch date comes before the promised content delivery date.",
    followUp: "Confirm whether the launch date changes or temporary content is acceptable.",
  },
  {
    id: "online-payments",
    title: "Online payments in the first release",
    status: "Excluded",
    sourceIds: ["request-4"],
    explanation: "The client explicitly excluded online payments from the first version.",
    followUp: "Keep this outside the first-release scope unless the client changes the decision.",
  },
  {
    id: "product-reviews",
    title: "Product reviews",
    status: "Unmentioned",
    sourceIds: [],
    explanation: "Product reviews do not appear in the request. This is not an approved requirement.",
    followUp: "Only add it to scope after a reviewer proposes it and the client approves it.",
  },
];

export const sampleDecisionHistory: DecisionEvent[] = [
  {
    id: "sample-confirmation",
    requirementTitle: "Product browsing",
    action: "Confirmed in demo data",
    detail: "This example represents a reviewer action. It is not a real client decision.",
    actor: "Sample reviewer",
    when: "Sample event",
    sample: true,
  },
  {
    id: "sample-confirmation-accounts",
    requirementTitle: "Customer accounts",
    action: "Confirmed in demo data",
    detail: "This example represents a separate reviewer action. It is not a real client decision.",
    actor: "Sample reviewer",
    when: "Sample event",
    sample: true,
  },
];
