import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Group, Mesh, MeshStandardMaterial, type Material } from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { createScrambleTurns, inverseLayerTurns, type LayerTurn } from "./cubeMotion";

const CUBE_PITCH = 1.02;
const CUBIE_SIZE = 0.94;
const TURN_DURATION = 0.3;
const SOLVED_PAUSE = 1.5;

type FaceColor = "dark" | "right" | "left" | "top" | "bottom" | "front" | "back";
type Coordinate = { x: -1 | 0 | 1; y: -1 | 0 | 1; z: -1 | 0 | 1 };

interface CubieDefinition {
  id: string;
  coordinate: Coordinate;
  faceColors: FaceColor[];
}

interface ActiveTurn {
  turn: LayerTurn;
  pivot: Group;
  cubies: Array<{ id: string; mesh: Mesh }>;
  elapsed: number;
}

const paletteColors: Record<FaceColor, string> = {
  dark: "#131A3A",
  right: "#4F46E5",
  left: "#E879F9",
  top: "#A78BFA",
  bottom: "#7C3AED",
  front: "#60A5FA",
  back: "#FFFFFF",
};

function faceColorsAt(coordinate: Coordinate): FaceColor[] {
  return [
    coordinate.x === 1 ? "right" : "dark",
    coordinate.x === -1 ? "left" : "dark",
    coordinate.y === 1 ? "top" : "dark",
    coordinate.y === -1 ? "bottom" : "dark",
    coordinate.z === 1 ? "front" : "dark",
    coordinate.z === -1 ? "back" : "dark",
  ];
}

function makeCubies(): CubieDefinition[] {
  const cubies: CubieDefinition[] = [];
  for (const x of [-1, 0, 1] as const) {
    for (const y of [-1, 0, 1] as const) {
      for (const z of [-1, 0, 1] as const) {
        const coordinate = { x, y, z };
        cubies.push({
          id: `${x},${y},${z}`,
          coordinate,
          faceColors: faceColorsAt(coordinate),
        });
      }
    }
  }
  return cubies;
}

function easeInOutCubic(progress: number) {
  return progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;
}

function snapAngle(angle: number) {
  const quarterTurn = Math.PI / 2;
  return Math.round(angle / quarterTurn) * quarterTurn;
}

function snapGridPosition(value: number) {
  return Math.round(value / CUBE_PITCH) * CUBE_PITCH;
}

function isInLayer(coordinate: Coordinate, turn: LayerTurn) {
  return coordinate[turn.axis] === turn.layer;
}

function Cubie({
  definition,
  geometry,
  palette,
  register,
}: {
  definition: CubieDefinition;
  geometry: RoundedBoxGeometry;
  palette: Record<FaceColor, MeshStandardMaterial>;
  register: (id: string, mesh: Mesh | null) => void;
}) {
  const materials = definition.faceColors.map((faceColor) => palette[faceColor]);

  return (
    <mesh
      ref={(mesh) => register(definition.id, mesh)}
      position={[
        definition.coordinate.x * CUBE_PITCH,
        definition.coordinate.y * CUBE_PITCH,
        definition.coordinate.z * CUBE_PITCH,
      ]}
      geometry={geometry}
      material={materials as Material[]}
      dispose={null}
      castShadow={false}
      receiveShadow={false}
    />
  );
}

function CubeScene() {
  const definitions = useMemo(makeCubies, []);
  const rootRef = useRef<Group>(null);
  const meshesRef = useRef<Map<string, Mesh>>(new Map());
  const coordinatesRef = useRef<Map<string, Coordinate>>(new Map());
  const activeTurnRef = useRef<ActiveTurn | null>(null);
  const cleanupTimerRef = useRef<number | null>(null);
  const sequenceRef = useRef<LayerTurn[]>(createScrambleTurns());
  const queueRef = useRef<LayerTurn[]>([...sequenceRef.current]);
  const phaseRef = useRef<"scramble" | "solve">("scramble");
  const pauseUntilRef = useRef(0);
  const geometry = useMemo(
    () => new RoundedBoxGeometry(CUBIE_SIZE, CUBIE_SIZE, CUBIE_SIZE, 2, 0.075),
    [],
  );
  const palette = useMemo<Record<FaceColor, MeshStandardMaterial>>(() => ({
    dark: new MeshStandardMaterial({ color: paletteColors.dark, roughness: 0.72 }),
    right: new MeshStandardMaterial({ color: paletteColors.right, roughness: 0.46 }),
    left: new MeshStandardMaterial({ color: paletteColors.left, roughness: 0.46 }),
    top: new MeshStandardMaterial({ color: paletteColors.top, roughness: 0.46 }),
    bottom: new MeshStandardMaterial({ color: paletteColors.bottom, roughness: 0.46 }),
    front: new MeshStandardMaterial({ color: paletteColors.front, roughness: 0.46 }),
    back: new MeshStandardMaterial({ color: paletteColors.back, roughness: 0.46 }),
  }), []);

  if (coordinatesRef.current.size === 0) {
    for (const definition of definitions) coordinatesRef.current.set(definition.id, definition.coordinate);
  }

  useEffect(() => {
    if (cleanupTimerRef.current !== null) {
      window.clearTimeout(cleanupTimerRef.current);
      cleanupTimerRef.current = null;
    }

    return () => {
      // Deferring cleanup lets React StrictMode cancel its development-only
      // effect replay without leaving the still-mounted scene with disposed assets.
      cleanupTimerRef.current = window.setTimeout(() => {
        activeTurnRef.current?.pivot.removeFromParent();
        activeTurnRef.current = null;
        geometry.dispose();
        Object.values(palette).forEach((material) => material.dispose());
        cleanupTimerRef.current = null;
      }, 0);
    };
  }, [geometry, palette]);

  function registerMesh(id: string, mesh: Mesh | null) {
    if (mesh) meshesRef.current.set(id, mesh);
    else meshesRef.current.delete(id);
  }

  function beginTurn(turn: LayerTurn) {
    const root = rootRef.current;
    if (!root) return;

    const pivot = new Group();
    pivot.name = "scrambler-layer-turn-pivot";
    root.add(pivot);

    const cubies: ActiveTurn["cubies"] = [];
    for (const [id, coordinate] of coordinatesRef.current) {
      if (!isInLayer(coordinate, turn)) continue;
      const mesh = meshesRef.current.get(id);
      if (!mesh) continue;
      pivot.attach(mesh);
      cubies.push({ id, mesh });
    }

    activeTurnRef.current = { turn, pivot, cubies, elapsed: 0 };
  }

  function finishTurn(active: ActiveTurn) {
    const root = rootRef.current;
    if (!root) return;

    for (const { id, mesh } of active.cubies) {
      root.attach(mesh);
      mesh.position.set(
        snapGridPosition(mesh.position.x),
        snapGridPosition(mesh.position.y),
        snapGridPosition(mesh.position.z),
      );
      mesh.rotation.set(
        snapAngle(mesh.rotation.x),
        snapAngle(mesh.rotation.y),
        snapAngle(mesh.rotation.z),
      );
      coordinatesRef.current.set(id, {
        x: Math.round(mesh.position.x / CUBE_PITCH) as Coordinate["x"],
        y: Math.round(mesh.position.y / CUBE_PITCH) as Coordinate["y"],
        z: Math.round(mesh.position.z / CUBE_PITCH) as Coordinate["z"],
      });
    }

    active.pivot.removeFromParent();
    activeTurnRef.current = null;
  }

  useFrame(({ clock }, delta) => {
    const root = rootRef.current;
    if (root) root.rotation.y += (Math.PI * 2 / 8) * delta;

    const active = activeTurnRef.current;
    if (active) {
      active.elapsed += delta;
      const progress = Math.min(1, active.elapsed / TURN_DURATION);
      active.pivot.rotation[active.turn.axis] = active.turn.direction * (Math.PI / 2) * easeInOutCubic(progress);
      if (progress >= 1) finishTurn(active);
      return;
    }

    if (clock.elapsedTime < pauseUntilRef.current) return;
    if (queueRef.current.length === 0) {
      if (phaseRef.current === "scramble") {
        phaseRef.current = "solve";
        queueRef.current = inverseLayerTurns(sequenceRef.current);
      } else {
        phaseRef.current = "scramble";
        sequenceRef.current = createScrambleTurns();
        queueRef.current = [...sequenceRef.current];
        pauseUntilRef.current = clock.elapsedTime + SOLVED_PAUSE;
        return;
      }
    }

    const nextTurn = queueRef.current.shift();
    if (nextTurn) beginTurn(nextTurn);
  });

  return (
    <group ref={rootRef} rotation={[0.24, -0.38, 0]} dispose={null}>
      {definitions.map((definition) => (
        <Cubie
          key={definition.id}
          definition={definition}
          geometry={geometry}
          palette={palette}
          register={registerMesh}
        />
      ))}
    </group>
  );
}

export function ScramblerCube() {
  return (
    <Canvas
      aria-hidden="true"
      camera={{ position: [4.4, 3.5, 5], fov: 36, near: 0.1, far: 100 }}
      dpr={[1, 1.7]}
      gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
      style={{ background: "transparent" }}
      onCreated={({ gl }) => gl.setClearColor(paletteColors.dark, 0)}
    >
      <ambientLight intensity={1.15} />
      <directionalLight position={[4, 6, 5]} intensity={2.1} />
      <directionalLight position={[-4, -2, -4]} intensity={0.45} />
      <CubeScene />
    </Canvas>
  );
}
