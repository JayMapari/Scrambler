import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, CircleHelp, MessageSquareText } from "lucide-react";
import type { ClarificationFlowDefinition } from "../data/clarifications";
import { ActionButton } from "./ActionButton";

interface ClarificationFlowProps {
  flow: ClarificationFlowDefinition;
  onSave: (summary: string) => void;
  onCancel: () => void;
}

export function ClarificationFlow({ flow, onSave, onCancel }: ClarificationFlowProps) {
  const [path, setPath] = useState<string[]>([flow.startQuestionId]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState(false);
  const currentId = path[path.length - 1];
  const currentQuestion = flow.questions[currentId];

  function chooseAnswer(choiceId: string, nextQuestionId?: string) {
    const currentPath = path.slice(0, path.indexOf(currentId) + 1);
    const keptAnswers = Object.fromEntries(
      Object.entries(answers).filter(([questionId]) => currentPath.includes(questionId)),
    );
    setAnswers({ ...keptAnswers, [currentId]: choiceId });
    if (nextQuestionId) {
      setPath([...currentPath, nextQuestionId]);
      setReviewing(false);
    } else {
      setReviewing(true);
    }
  }

  function goBack() {
    if (reviewing) {
      setReviewing(false);
      return;
    }
    if (path.length > 1) setPath((current) => current.slice(0, -1));
  }

  function saveDraft() {
    const summary = path
      .map((questionId) => {
        const question = flow.questions[questionId];
        const answer = question.choices.find((choice) => choice.id === answers[questionId]);
        return answer ? `${question.prompt} — ${answer.label}` : null;
      })
      .filter((line): line is string => line !== null)
      .join("; ");
    onSave(summary);
  }

  return (
    <section aria-labelledby="clarification-flow-heading" className="mt-3 rounded-xl border border-accent-violet/25 bg-surface p-3 shadow-sm sm:p-4">
      <div className="mb-3 flex items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-highlight text-accent-violet">
          <MessageSquareText size={16} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-accent-violet">Client clarification · local draft</p>
          <h3 id="clarification-flow-heading" className="mt-0.5 text-sm font-bold text-ink-primary">{flow.title}</h3>
        </div>
        <span className="rounded-full bg-page px-2 py-1 text-[10px] font-semibold text-ink-secondary">
          {reviewing ? "Review" : `Question ${path.length}`}
        </span>
      </div>

      {reviewing ? (
        <div>
          <h4 className="text-xs font-bold text-ink-primary">Review this draft</h4>
          <ol className="mt-2 space-y-2">
            {path.map((questionId, index) => {
              const question = flow.questions[questionId];
              const answer = question.choices.find((choice) => choice.id === answers[questionId]);
              return (
                <li key={questionId} className="rounded-lg border border-line bg-page px-3 py-2">
                  <p className="text-[10px] font-medium text-ink-secondary">Question {index + 1}</p>
                  <p className="mt-0.5 text-xs font-semibold text-ink-primary">{question.prompt}</p>
                  <p className="mt-1 text-xs text-accent-indigo">{answer?.label ?? "No answer selected"}</p>
                </li>
              );
            })}
          </ol>
          <p className="mt-3 flex items-start gap-1.5 text-[10px] leading-relaxed text-ink-secondary">
            <CircleHelp size={12} className="mt-0.5 shrink-0 text-accent-violet" aria-hidden="true" />
            Saving creates a local draft and history entry. It does not change the requirement status or record client approval.
          </p>
        </div>
      ) : (
        <div>
          <p className="text-xs font-bold leading-relaxed text-ink-primary">{currentQuestion.prompt}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {currentQuestion.choices.map((choice) => (
              <button
                key={choice.id}
                type="button"
                aria-pressed={answers[currentId] === choice.id}
                onClick={() => chooseAnswer(choice.id, choice.nextQuestionId)}
                className={`flex min-h-10 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-violet ${
                  answers[currentId] === choice.id
                    ? "border-accent-violet bg-highlight text-accent-violet"
                    : "border-line bg-surface text-ink-secondary hover:border-accent-violet/40 hover:bg-page"
                }`}
              >
                {choice.label}
                <ArrowRight size={13} className="shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <ActionButton variant="secondary" onClick={goBack} disabled={path.length === 1 && !reviewing}>
          <ArrowLeft size={13} aria-hidden="true" />
          Back
        </ActionButton>
        {reviewing && (
          <ActionButton variant="primary" onClick={saveDraft}>
            <Check size={13} aria-hidden="true" />
            Save question draft
          </ActionButton>
        )}
        <ActionButton variant="secondary" className="ml-auto" onClick={onCancel}>Cancel</ActionButton>
      </div>
    </section>
  );
}
