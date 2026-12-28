import type { CSSProperties } from "react";
import "./ScramblerLogo.css";

export interface ScramblerLogoProps {
  size?: number;
  animated?: boolean;
  showWordmark?: boolean;
  className?: string;
}

function FaceTiles({ count = 2 }: { count?: 2 | 4 }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <span className="scrambler-cube__tile" key={index} />
      ))}
    </>
  );
}

function CubeFace({
  face,
  color,
  tiles = 2,
}: {
  face: string;
  color: "lavender" | "violet" | "indigo";
  tiles?: 2 | 4;
}) {
  return (
    <span className={`scrambler-cube__face scrambler-cube__face--${face} scrambler-cube__face--${color}`}>
      <FaceTiles count={tiles} />
    </span>
  );
}

function AnimatedCube() {
  return (
    <span className="scrambler-logo__scene" aria-hidden="true">
      <span className="scrambler-logo__tilt">
        <span className="scrambler-logo__rotor">
          <span className="scrambler-cube__layer scrambler-cube__layer--top">
            <CubeFace face="top" color="lavender" tiles={4} />
            <CubeFace face="front" color="violet" />
            <CubeFace face="back" color="violet" />
            <CubeFace face="left" color="indigo" />
            <CubeFace face="right" color="indigo" />
          </span>
          <span className="scrambler-cube__layer scrambler-cube__layer--bottom">
            <CubeFace face="bottom" color="lavender" tiles={4} />
            <CubeFace face="front" color="violet" />
            <CubeFace face="back" color="violet" />
            <CubeFace face="left" color="indigo" />
            <CubeFace face="right" color="indigo" />
          </span>
        </span>
      </span>
    </span>
  );
}

export function ScramblerLogo({
  size = 48,
  animated = false,
  showWordmark = true,
  className = "",
}: ScramblerLogoProps) {
  const style = { "--scrambler-logo-size": `${size}px` } as CSSProperties;
  const label = showWordmark ? "Scrambler" : "Scrambler logo";

  return (
    <span
      className={`scrambler-logo ${animated ? "scrambler-logo--animated" : ""} ${className}`.trim()}
      style={style}
      role="img"
      aria-label={label}
    >
      <span className="scrambler-logo__mark" aria-hidden="true">
        <img className="scrambler-logo__static" src="/scrambler-icon.svg" alt="" />
        {animated && <AnimatedCube />}
      </span>
      {showWordmark && <span className="scrambler-logo__wordmark" aria-hidden="true">Scrambler</span>}
    </span>
  );
}
