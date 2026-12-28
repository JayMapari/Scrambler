import { lazy, Suspense, useEffect, useState, type CSSProperties } from "react";
import "./ScramblerLogo.css";

export interface ScramblerLogoProps {
  size?: number;
  animated?: boolean;
  showWordmark?: boolean;
  className?: string;
}

const LazyScramblerCube = lazy(async () => {
  const module = await import("./ScramblerCube");
  return { default: module.ScramblerCube };
});

function usePrefersReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return reducedMotion;
}

export function ScramblerLogo({
  size = 48,
  animated = false,
  showWordmark = true,
  className = "",
}: ScramblerLogoProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const showCube = animated && !prefersReducedMotion;
  const style = { "--scrambler-logo-size": `${size}px` } as CSSProperties;

  return (
    <span
      className={`scrambler-logo ${className}`.trim()}
      style={style}
      role="img"
      aria-label={showWordmark ? "Scrambler" : "Scrambler logo"}
    >
      <span className="scrambler-logo__mark" aria-hidden="true">
        {showCube ? (
          <span className="scrambler-logo__scene">
            <Suspense fallback={<img className="scrambler-logo__static" src="/scrambler-icon.svg" alt="" />}>
              <LazyScramblerCube />
            </Suspense>
          </span>
        ) : (
          <img className="scrambler-logo__static" src="/scrambler-icon.svg" alt="" />
        )}
      </span>
      {showWordmark && <span className="scrambler-logo__wordmark" aria-hidden="true">Scrambler</span>}
    </span>
  );
}
