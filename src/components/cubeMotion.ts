export type TurnAxis = "x" | "y" | "z";

export interface LayerTurn {
  axis: TurnAxis;
  layer: -1 | 0 | 1;
  direction: -1 | 1;
}

const axes: TurnAxis[] = ["x", "y", "z"];
const layers: Array<-1 | 0 | 1> = [-1, 0, 1];

export function createScrambleTurns(random: () => number = Math.random): LayerTurn[] {
  const turns: LayerTurn[] = axes.flatMap((axis) =>
    layers.map((layer) => ({ axis, layer, direction: random() < 0.5 ? -1 : 1 })),
  );

  while (turns.length < 12) {
    turns.push({
      axis: axes[Math.floor(random() * axes.length)],
      layer: layers[Math.floor(random() * layers.length)],
      direction: random() < 0.5 ? -1 : 1,
    });
  }

  for (let index = turns.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [turns[index], turns[swapIndex]] = [turns[swapIndex], turns[index]];
  }

  return turns;
}

export function inverseLayerTurns(turns: LayerTurn[]): LayerTurn[] {
  return turns.slice().reverse().map((turn) => ({
    ...turn,
    direction: turn.direction === 1 ? -1 : 1,
  }));
}
