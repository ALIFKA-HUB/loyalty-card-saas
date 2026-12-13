"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type ReactElement } from "react";
import * as THREE from "three";
import {
  evaluateCardColorContrast,
  unitLabelForMode,
  type ProgramBrand,
  type ProgramMode,
} from "@/shared/client/program-types";
import type { MotionPlan } from "@/features/card3d/result-card";

export interface CardSceneProps {
  merchantName: string;
  mode: ProgramMode;
  brand: ProgramBrand;
  balance: number;
  motionPlan: MotionPlan;
  animateOnce: boolean;
  onContextLost: () => void;
}

const CARD_WIDTH = 2.6;
const CARD_HEIGHT = CARD_WIDTH / 1.586;
const CARD_DEPTH = 0.026; // ~1% lebar kartu sesuai DESIGN.md
const CARD_RADIUS = 0.14;
const MAX_TILT_RAD = (10 * Math.PI) / 180;

function createRoundedCardGeometry(): THREE.ExtrudeGeometry {
  const halfW = CARD_WIDTH / 2;
  const halfH = CARD_HEIGHT / 2;
  const r = CARD_RADIUS;

  const shape = new THREE.Shape();
  shape.moveTo(-halfW + r, -halfH);
  shape.lineTo(halfW - r, -halfH);
  shape.quadraticCurveTo(halfW, -halfH, halfW, -halfH + r);
  shape.lineTo(halfW, halfH - r);
  shape.quadraticCurveTo(halfW, halfH, halfW - r, halfH);
  shape.lineTo(-halfW + r, halfH);
  shape.quadraticCurveTo(-halfW, halfH, -halfW, halfH - r);
  shape.lineTo(-halfW, -halfH + r);
  shape.quadraticCurveTo(-halfW, -halfH, -halfW + r, -halfH);

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: CARD_DEPTH,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geometry.center();
  return geometry;
}

// ponytail: tekstur muka kartu dibuat di canvas memori lokal tanpa aset eksternal atau shader kompleks
function createCardFaceTexture(
  merchantName: string,
  mode: ProgramMode,
  brand: ProgramBrand,
  balance: number,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 484;
  const ctx = canvas.getContext("2d");

  const safeColor = /^#[0-9a-f]{6}$/i.test(brand.card_color)
    ? brand.card_color
    : "#263A2E";
  const contrast = evaluateCardColorContrast(safeColor);

  if (ctx) {
    ctx.fillStyle = safeColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Motif latar ringan sesuai pilihan foil merek
    ctx.strokeStyle =
      contrast.textColor === "#FFFCF4"
        ? "rgba(255,252,244,0.09)"
        : "rgba(33,31,27,0.09)";
    ctx.lineWidth = 2;
    if (brand.foil === "fine_lines") {
      for (let x = -canvas.height; x < canvas.width + canvas.height; x += 22) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + canvas.height, canvas.height);
        ctx.stroke();
      }
    } else {
      const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      grad.addColorStop(0.2, "rgba(255,255,255,0)");
      grad.addColorStop(0.5, "rgba(255,255,255,0.12)");
      grad.addColorStop(0.8, "rgba(255,255,255,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    const unitLabel = unitLabelForMode(mode);
    ctx.fillStyle = contrast.textColor;
    ctx.font = "700 36px system-ui, sans-serif";
    ctx.fillText(merchantName.trim() || "Dompet Saffron", 44, 78);

    ctx.textAlign = "right";
    ctx.font = "800 34px system-ui, sans-serif";
    ctx.fillText(`${balance} ${unitLabel}`, canvas.width - 44, 78);
    ctx.textAlign = "left";

    if (mode === "points") {
      ctx.font = "800 72px system-ui, sans-serif";
      ctx.fillText(`${balance} poin`, 44, 290);
    } else {
      const slots = 10;
      const startX = 68;
      const startY = 230;
      const colGap = 136;
      const rowGap = 108;
      for (let i = 0; i < slots; i += 1) {
        const col = i % 5;
        const row = Math.floor(i / 5);
        const cx = startX + col * colGap;
        const cy = startY + row * rowGap;
        const filled = i < balance;

        ctx.beginPath();
        ctx.arc(cx, cy, 34, 0, Math.PI * 2);
        ctx.fillStyle = filled
          ? contrast.textColor === "#FFFCF4"
            ? "rgba(255,252,244,0.28)"
            : "rgba(33,31,27,0.22)"
          : "transparent";
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = contrast.textColor;
        ctx.stroke();
      }
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function CardMesh({
  merchantName,
  mode,
  brand,
  balance,
  motionPlan,
  animateOnce,
  onContextLost,
  targetTiltRef,
}: CardSceneProps & {
  targetTiltRef: React.MutableRefObject<{ x: number; y: number }>;
}): ReactElement {
  const groupRef = useRef<THREE.Group>(null);
  const foilMeshRef = useRef<THREE.Mesh>(null);
  const stampMeshRef = useRef<THREE.Mesh>(null);
  const elapsedMsRef = useRef<number>(0);
  const introDoneRef = useRef<boolean>(
    !animateOnce || motionPlan.durationMs <= 0,
  );

  const { gl, invalidate } = useThree();

  useEffect(() => {
    const canvasEl = gl.domElement;
    const handleLost = (event: Event): void => {
      event.preventDefault();
      onContextLost();
    };
    canvasEl.addEventListener("webglcontextlost", handleLost);
    return () => {
      canvasEl.removeEventListener("webglcontextlost", handleLost);
    };
  }, [gl, onContextLost]);

  const cardGeometry = useMemo(() => createRoundedCardGeometry(), []);
  const faceTexture = useMemo(
    () => createCardFaceTexture(merchantName, mode, brand, balance),
    [balance, brand, merchantName, mode],
  );
  const faceGeometry = useMemo(
    () => new THREE.PlaneGeometry(CARD_WIDTH - 0.12, CARD_HEIGHT - 0.12),
    [],
  );
  const foilGeometry = useMemo(
    () => new THREE.PlaneGeometry(0.42, CARD_HEIGHT - 0.14),
    [],
  );
  const stampGeometry = useMemo(
    () => new THREE.RingGeometry(0.08, 0.13, 24),
    [],
  );

  useEffect(() => {
    return () => {
      cardGeometry.dispose();
      faceTexture.dispose();
      faceGeometry.dispose();
      foilGeometry.dispose();
      stampGeometry.dispose();
    };
  }, [
    cardGeometry,
    faceGeometry,
    faceTexture,
    foilGeometry,
    stampGeometry,
  ]);

  useEffect(() => {
    if (!introDoneRef.current) {
      invalidate();
    }
  }, [invalidate]);

  useFrame((_, deltaSeconds) => {
    const group = groupRef.current;
    if (!group) {
      return;
    }

    let keepRendering = false;

    if (!introDoneRef.current) {
      elapsedMsRef.current += Math.min(deltaSeconds, 0.05) * 1000;
      const t = elapsedMsRef.current;

      // 120–320ms: angkat lembut dari 6° ke depan (0°)
      const liftRad = (motionPlan.liftFromDeg * Math.PI) / 180;
      if (t <= 120) {
        group.rotation.x = liftRad;
      } else if (t < 320) {
        const p = (t - 120) / 200;
        const eased = 1 - (1 - p) * (1 - p);
        group.rotation.x = liftRad * (1 - eased);
      } else {
        group.rotation.x = 0;
      }

      // 320–500ms: cap mendarat sekali jika ada perolehan
      if (stampMeshRef.current) {
        if (motionPlan.stampDrop && t >= 320 && t <= 500) {
          const p = (t - 320) / 180;
          const scale = 1.45 - 0.45 * p;
          stampMeshRef.current.visible = true;
          stampMeshRef.current.scale.set(scale, scale, 1);
        } else {
          stampMeshRef.current.visible = motionPlan.stampDrop && t >= 500;
          stampMeshRef.current.scale.set(1, 1, 1);
        }
      }

      // 420–760ms: satu sapuan foil pada muka kartu
      if (foilMeshRef.current) {
        if (motionPlan.foilSweep && t >= 420 && t < 760) {
          const p = (t - 420) / 340;
          foilMeshRef.current.visible = true;
          foilMeshRef.current.position.x = -1.1 + p * 2.2;
        } else {
          foilMeshRef.current.visible = false;
        }
      }

      if (t >= motionPlan.durationMs) {
        introDoneRef.current = true;
        group.rotation.set(0, 0, 0);
        if (foilMeshRef.current) {
          foilMeshRef.current.visible = false;
        }
      } else {
        keepRendering = true;
      }
    } else if (motionPlan.interactiveTilt) {
      const targetX = targetTiltRef.current.x;
      const targetY = targetTiltRef.current.y;
      group.rotation.x += (targetX - group.rotation.x) * 0.22;
      group.rotation.y += (targetY - group.rotation.y) * 0.22;

      if (
        Math.abs(targetX - group.rotation.x) > 0.002 ||
        Math.abs(targetY - group.rotation.y) > 0.002
      ) {
        keepRendering = true;
      } else {
        group.rotation.x = targetX;
        group.rotation.y = targetY;
      }
    }

    if (keepRendering) {
      invalidate();
    }
  });

  const safeColor = /^#[0-9a-f]{6}$/i.test(brand.card_color)
    ? brand.card_color
    : "#263A2E";

  return (
    <group ref={groupRef}>
      <mesh geometry={cardGeometry}>
        <meshStandardMaterial
          color={safeColor}
          roughness={0.36}
          metalness={0.18}
        />
      </mesh>

      <mesh geometry={faceGeometry} position={[0, 0, CARD_DEPTH / 2 + 0.005]}>
        <meshBasicMaterial map={faceTexture} />
      </mesh>

      <mesh
        ref={foilMeshRef}
        geometry={foilGeometry}
        position={[0, 0, CARD_DEPTH / 2 + 0.007]}
        visible={false}
      >
        <meshBasicMaterial color="#FFCB50" transparent opacity={0.28} />
      </mesh>

      <mesh
        ref={stampMeshRef}
        geometry={stampGeometry}
        position={[0.78, -0.35, CARD_DEPTH / 2 + 0.008]}
        visible={false}
      >
        <meshBasicMaterial color="#FFCB50" />
      </mesh>
    </group>
  );
}

export function CardScene(props: CardSceneProps): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const targetTiltRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const draggingRef = useRef<boolean>(false);
  const invalidateRef = useRef<(() => void) | null>(null);

  function updateTilt(clientX: number, clientY: number): void {
    const el = containerRef.current;
    if (!el || !props.motionPlan.interactiveTilt) {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }
    const nx = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, ((clientY - rect.top) / rect.height) * 2 - 1));
    targetTiltRef.current = {
      x: ny * MAX_TILT_RAD,
      y: nx * MAX_TILT_RAD,
    };
    invalidateRef.current?.();
  }

  function resetTilt(): void {
    draggingRef.current = false;
    targetTiltRef.current = { x: 0, y: 0 };
    invalidateRef.current?.();
  }

  return (
    <div
      ref={containerRef}
      style={{ touchAction: "pan-y" }}
      onPointerDown={(event) => {
        if (!props.motionPlan.interactiveTilt) {
          return;
        }
        draggingRef.current = true;
        updateTilt(event.clientX, event.clientY);
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current) {
          return;
        }
        updateTilt(event.clientX, event.clientY);
      }}
      onPointerUp={resetTilt}
      onPointerCancel={resetTilt}
      onPointerLeave={resetTilt}
      className="aspect-[1.586/1] w-full overflow-hidden rounded-[20px]"
    >
      <Canvas
        frameloop="demand"
        dpr={[1, 1.5]}
        camera={{ position: [0, 0, 3.2], fov: 36 }}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
        onCreated={({ invalidate }) => {
          invalidateRef.current = invalidate;
        }}
      >
        <ambientLight intensity={0.9} />
        <directionalLight position={[2.4, 3.2, 4]} intensity={1.3} />
        <directionalLight position={[-2.2, -1.6, 2.5]} intensity={0.45} />
        <CardMesh {...props} targetTiltRef={targetTiltRef} />
      </Canvas>
    </div>
  );
}
