export interface ClarificationChoice {
  id: string;
  label: string;
  nextQuestionId?: string;
}

export interface ClarificationQuestion {
  id: string;
  prompt: string;
  choices: ClarificationChoice[];
}

export interface ClarificationFlowDefinition {
  title: string;
  startQuestionId: string;
  questions: Record<string, ClarificationQuestion>;
}

const clarificationFlows: Record<string, ClarificationFlowDefinition> = {
  "content-format": {
    title: "Product content details",
    startQuestionId: "which-detail",
    questions: {
      "which-detail": {
        id: "which-detail",
        prompt: "Which product detail should we clarify first?",
        choices: [
          { id: "count", label: "Product count", nextQuestionId: "product-count" },
          { id: "images", label: "Image format", nextQuestionId: "image-format" },
          { id: "owner", label: "Description owner", nextQuestionId: "description-owner" },
        ],
      },
      "product-count": {
        id: "product-count",
        prompt: "How many products should the first release include?",
        choices: [
          { id: "1-50", label: "1–50" },
          { id: "51-200", label: "51–200" },
          { id: "201-plus", label: "More than 200" },
          { id: "later", label: "We will confirm later" },
        ],
      },
      "image-format": {
        id: "image-format",
        prompt: "Which image files can the client provide?",
        choices: [
          { id: "jpg-png", label: "JPEG or PNG" },
          { id: "webp", label: "WebP" },
          { id: "existing", label: "Use the formats they already have" },
          { id: "later", label: "We will confirm later" },
        ],
      },
      "description-owner": {
        id: "description-owner",
        prompt: "Who will write the product descriptions?",
        choices: [
          { id: "client", label: "The client" },
          { id: "project-team", label: "The project team" },
          { id: "shared", label: "Both teams" },
          { id: "later", label: "We will confirm later" },
        ],
      },
    },
  },
  "modern-definition": {
    title: "What “modern” means",
    startQuestionId: "modern-meaning",
    questions: {
      "modern-meaning": {
        id: "modern-meaning",
        prompt: "What should “modern” mean for this website?",
        choices: [
          { id: "clean", label: "Clean and minimal", nextQuestionId: "visual-guide" },
          { id: "feature-rich", label: "Feature-rich", nextQuestionId: "priority" },
          { id: "references", label: "Use reference websites", nextQuestionId: "reference-timing" },
        ],
      },
      "visual-guide": {
        id: "visual-guide",
        prompt: "What should guide the clean, minimal visual direction?",
        choices: [
          { id: "brand", label: "Existing brand guidelines" },
          { id: "examples", label: "Examples from the client" },
          { id: "designer", label: "A proposal from the design team" },
        ],
      },
      priority: {
        id: "priority",
        prompt: "Which experience should the design make easiest?",
        choices: [
          { id: "browsing", label: "Browsing products" },
          { id: "mobile", label: "Using the site on mobile" },
          { id: "accounts", label: "Managing an account" },
        ],
      },
      "reference-timing": {
        id: "reference-timing",
        prompt: "When can the client share reference websites?",
        choices: [
          { id: "now", label: "Before design begins" },
          { id: "review", label: "At the next review" },
          { id: "none", label: "No references are available" },
        ],
      },
    },
  },
  "launch-timing": {
    title: "Launch and content dates",
    startQuestionId: "fixed-date",
    questions: {
      "fixed-date": {
        id: "fixed-date",
        prompt: "Which date should the project plan treat as fixed?",
        choices: [
          { id: "friday", label: "The Friday launch", nextQuestionId: "friday-content" },
          { id: "monday", label: "The Monday content delivery", nextQuestionId: "monday-launch" },
          { id: "neither", label: "Neither date is confirmed", nextQuestionId: "date-owner" },
        ],
      },
      "friday-content": {
        id: "friday-content",
        prompt: "Can the Friday launch use temporary product content?",
        choices: [
          { id: "yes", label: "Yes, temporary content is acceptable" },
          { id: "no", label: "No, final content must be ready" },
          { id: "ask-team", label: "The project team needs to advise" },
        ],
      },
      "monday-launch": {
        id: "monday-launch",
        prompt: "Should the launch move until the Monday content arrives?",
        choices: [
          { id: "move", label: "Yes, launch after content delivery" },
          { id: "keep-friday", label: "No, keep the Friday launch" },
          { id: "ask-team", label: "The project team needs to advise" },
        ],
      },
      "date-owner": {
        id: "date-owner",
        prompt: "Who will confirm the project dates?",
        choices: [
          { id: "client", label: "The client" },
          { id: "project-lead", label: "The project lead" },
          { id: "joint", label: "Both teams together" },
        ],
      },
    },
  },
};

export function getClarificationFlow(requirementId: string): ClarificationFlowDefinition | undefined {
  return clarificationFlows[requirementId];
}
