import { useLayoutEffect, useState, type RefObject } from "react";

interface SourceConnectorProps {
  containerRef: RefObject<HTMLDivElement | null>;
  sourceId: string | null;
  requirementId: string | null;
}

interface ConnectorCurve {
  path: string;
  width: number;
  height: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

export function SourceConnector({ containerRef, sourceId, requirementId }: SourceConnectorProps) {
  const [curve, setCurve] = useState<ConnectorCurve | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !sourceId || !requirementId) {
      setCurve(null);
      return;
    }

    const updateCurve = () => {
      const source = container.querySelector<HTMLElement>(`[data-source-id="${CSS.escape(sourceId)}"]`);
      const requirement = container.querySelector<HTMLElement>(
        `[data-requirement-id="${CSS.escape(requirementId)}"] [data-requirement-trigger]`,
      );
      if (!source || !requirement) {
        setCurve(null);
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const sourceRect = source.getBoundingClientRect();
      const requirementRect = requirement.getBoundingClientRect();
      const startX = sourceRect.right - containerRect.left;
      const startY = sourceRect.top + sourceRect.height / 2 - containerRect.top;
      const endX = requirementRect.right - containerRect.left;
      const endY = requirementRect.top + requirementRect.height / 2 - containerRect.top;
      const railX = Math.max(startX, endX) + 14;
      const controlY = Math.max(14, Math.abs(endY - startY) * 0.42);
      const path = `M ${startX} ${startY} C ${railX} ${startY + controlY}, ${railX} ${endY - controlY}, ${endX} ${endY}`;

      setCurve({
        path,
        width: containerRect.width,
        height: containerRect.height,
        startX,
        startY,
        endX,
        endY,
      });
    };

    updateCurve();
    const observer = new ResizeObserver(updateCurve);
    observer.observe(container);
    const mutationObserver = new MutationObserver(updateCurve);
    mutationObserver.observe(container, { childList: true, subtree: true });
    window.addEventListener("resize", updateCurve);
    window.addEventListener("scroll", updateCurve, true);

    return () => {
      observer.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("resize", updateCurve);
      window.removeEventListener("scroll", updateCurve, true);
    };
  }, [containerRef, requirementId, sourceId]);

  if (!curve) return null;

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 block h-full w-full overflow-visible lg:hidden"
      viewBox={`0 0 ${curve.width} ${curve.height}`}
      preserveAspectRatio="none"
    >
      <path d={curve.path} fill="none" stroke="var(--theme-accent-violet)" strokeWidth="2" strokeLinecap="round" />
      <circle cx={curve.startX} cy={curve.startY} r="3" fill="var(--theme-accent-violet)" />
      <circle cx={curve.endX} cy={curve.endY} r="3" fill="var(--theme-accent-violet)" />
    </svg>
  );
}
