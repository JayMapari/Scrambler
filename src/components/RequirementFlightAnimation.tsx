import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ActionButton } from "./ActionButton";

export interface FlightSentence {
  sourceId: string;
  requirementId: string;
  text: string;
}

interface RequirementFlightAnimationProps {
  active: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  sentences: FlightSentence[];
  onComplete: () => void;
}

interface FlightPosition extends FlightSentence {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  width: number;
  delay: number;
}

export function RequirementFlightAnimation({ active, containerRef, sentences, onComplete }: RequirementFlightAnimationProps) {
  const [flights, setFlights] = useState<FlightPosition[]>([]);
  const [moving, setMoving] = useState(false);
  const frameRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!active) {
      setFlights([]);
      setMoving(false);
      return;
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onComplete();
      return;
    }

    const container = containerRef.current;
    if (!container) {
      onComplete();
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const positions = sentences.flatMap((sentence, index) => {
      const source = container.querySelector<HTMLElement>(`[data-source-id="${CSS.escape(sentence.sourceId)}"]`);
      const requirementRow = container.querySelector<HTMLElement>(`[data-requirement-id="${CSS.escape(sentence.requirementId)}"]`);
      const requirement = requirementRow?.querySelector<HTMLElement>("[data-requirement-trigger]") ?? requirementRow;
      const scrollRegion = requirement?.closest<HTMLElement>("[data-requirements-scroll]");
      if (!source || !requirement) return [];

      const sourceRect = source.getBoundingClientRect();
      const requirementRect = requirement.getBoundingClientRect();
      const scrollRect = scrollRegion?.getBoundingClientRect();
      if (scrollRect && (requirementRect.bottom < scrollRect.top || requirementRect.top > scrollRect.bottom)) return [];

      const width = Math.min(260, Math.max(176, sourceRect.width * 0.72));
      const height = 40;
      return [{
        ...sentence,
        fromX: sourceRect.left - containerRect.left + 8,
        fromY: sourceRect.top - containerRect.top + (sourceRect.height - height) / 2,
        toX: requirementRect.left - containerRect.left + (requirementRect.width - width) / 2,
        toY: requirementRect.top - containerRect.top + (requirementRect.height - height) / 2,
        width,
        delay: index * 90,
      }];
    });

    if (positions.length === 0) {
      onComplete();
      return;
    }

    setFlights(positions);
    setMoving(false);
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = window.requestAnimationFrame(() => setMoving(true));
    });
    timerRef.current = window.setTimeout(onComplete, positions[positions.length - 1].delay + 640);

    return () => {
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [active, containerRef, onComplete, sentences]);

  function skip() {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    onComplete();
  }

  if (!active || flights.length === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-40" aria-label="Analyzing the sample request">
      <span className="sr-only" role="status">Analyzing the sample request.</span>
      {flights.map((flight) => (
        <div
          key={flight.sourceId}
          aria-hidden="true"
          className="absolute left-0 top-0 flex h-10 items-center overflow-hidden rounded-lg border border-accent-violet/35 bg-surface px-3 text-[10px] font-semibold leading-4 text-ink-primary shadow-md"
          style={{
            width: `${flight.width}px`,
            transform: moving
              ? `translate3d(${flight.toX}px, ${flight.toY}px, 0) scale(0.82)`
              : `translate3d(${flight.fromX}px, ${flight.fromY}px, 0) scale(1)`,
            transitionProperty: "transform",
            transitionDuration: "520ms",
            transitionTimingFunction: "cubic-bezier(0.22, 0.78, 0.24, 1)",
            transitionDelay: moving ? `${flight.delay}ms` : "0ms",
          }}
        >
          <span className="line-clamp-2">{flight.text}</span>
        </div>
      ))}
      <ActionButton
        variant="secondary"
        className="pointer-events-auto fixed bottom-4 right-4 z-50 shadow-md"
        onClick={skip}
        aria-label="Skip analysis animation"
      >
        Skip
      </ActionButton>
    </div>
  );
}
