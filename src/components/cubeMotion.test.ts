import { describe, expect, it } from "vitest";
import { createScrambleTurns, inverseLayerTurns } from "./cubeMotion";

describe("cube layer turns", () => {
  it("creates a 12-turn scramble covering every axis and layer", () => {
    const turns = createScrambleTurns(() => 0.42);

    expect(turns).toHaveLength(12);
    for (const axis of ["x", "y", "z"] as const) {
      expect(new Set(turns.filter((turn) => turn.axis === axis).map((turn) => turn.layer))).toEqual(new Set([-1, 0, 1]));
    }
    expect(turns.some((turn) => turn.layer === 0)).toBe(true);
  });

  it("solves by reversing the scramble and flipping each turn direction", () => {
    const scramble = createScrambleTurns(() => 0.36);
    const solve = inverseLayerTurns(scramble);

    expect(solve).toHaveLength(scramble.length);
    expect(solve).toEqual(scramble.slice().reverse().map((turn) => ({
      ...turn,
      direction: turn.direction === 1 ? -1 : 1,
    })));
  });
});
