import { FileText, Link2 } from "lucide-react";
import type { SourceSentence } from "../types";

interface RequestPanelProps {
  sentences: SourceSentence[];
  highlightedSourceIds: string[];
  onSelectSentence: (sourceId: string) => void;
}

export function RequestPanel({ sentences, highlightedSourceIds, onSelectSentence }: RequestPanelProps) {
  return (
    <section
      aria-labelledby="original-request-heading"
      className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface shadow-soft"
    >
      <div className="h-[5px] bg-accent-violet" aria-hidden="true" />
      <div className="p-4 sm:p-5">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-highlight text-accent-violet">
              <FileText size={17} aria-hidden="true" />
            </span>
            <div>
              <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.13em] text-accent-violet">Client input</p>
              <h2 id="original-request-heading" className="text-base font-bold tracking-[-0.025em]">
                Original request
              </h2>
            </div>
          </div>
          <span className="rounded-md border border-line px-2 py-1 text-[10px] font-semibold text-ink-secondary">
            {sentences.length} sentences
          </span>
        </div>

        <div className="mb-4 flex items-center gap-2 border-b border-line pb-3 text-xs text-ink-secondary">
          <span className="grid size-6 place-items-center rounded-full bg-page text-[10px] font-bold text-ink-secondary">CL</span>
          <span>Client request</span>
          <span className="ml-auto rounded-full bg-page px-2 py-1 text-[10px] font-medium">Source preserved</span>
        </div>

        <div className="space-y-2" aria-label="Selectable source sentences">
          {sentences.map((sentence, index) => {
            const highlighted = highlightedSourceIds.includes(sentence.id);
            return (
              <button
                key={sentence.id}
                data-source-id={sentence.id}
                type="button"
                aria-pressed={highlighted}
                onClick={() => onSelectSentence(sentence.id)}
                className={`client-sentence flex w-full gap-3 rounded-lg border px-3 py-3 text-left text-[15px] leading-[1.65] transition-colors sm:px-4 ${
                  highlighted
                    ? "border-accent-violet/35 bg-highlight/70 text-ink-primary shadow-sm"
                    : "border-transparent bg-page/70 text-ink-secondary hover:border-line hover:bg-page"
                }`}
              >
                <span className={`mt-0.5 shrink-0 font-interface text-[10px] font-bold ${highlighted ? "text-accent-violet" : "text-ink-secondary/70"}`}>
                  0{index + 1}
                </span>
                <span>{sentence.text}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 flex items-start gap-2 rounded-lg border border-line bg-surface px-3 py-3 text-xs leading-relaxed text-ink-secondary">
          <Link2 size={15} className="mt-0.5 shrink-0 text-accent-indigo" aria-hidden="true" />
          <p>Select a requirement on the right to highlight the exact sentence it came from.</p>
        </div>
      </div>
    </section>
  );
}
