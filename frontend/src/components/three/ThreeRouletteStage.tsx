import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export const EUROPEAN_WHEEL_ORDER: readonly number[] = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14,
  31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
] as const;

const RED_POCKETS = new Set<number>([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

export interface ThreeRouletteStageProps {
  /** Index 0..36 into EUROPEAN_WHEEL_ORDER for the target/current winning pocket */
  targetIndex: number;
  /** Incrementing trigger (> 0) that launches a spin + counter-rotating ball drop */
  spinTrigger: number;
  /** Whether a spin round is currently in motion */
  spinning: boolean;
  /** Latest settled outcome cue for subtle lighting accent */
  outcome?: 'win' | 'loss' | null;
  /** Fired when the ivory ball drops into the pocket ring */
  onBallDrop?: () => void;
  /** Fired the exact frame the ivory ball finishes settling into the winning pocket */
  onSpinComplete?: () => void;
  /** Optional wrapper className */
  className?: string;
}

const POCKET_COUNT = 37;
const SLICE_ANGLE = (Math.PI * 2) / POCKET_COUNT;
const TWO_PI = Math.PI * 2;
const ROTOR_OUTER_R = 1.64;
const POCKET_BED_R = 1.205;
const TRACK_BALL_R = 2.125;
const BALL_RADIUS = 0.08;
const SPIN_DURATION_MS = 3500;
const SPIN_DURATION_REDUCED_MS = 1100;

interface RotorTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
}

interface WoodTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

function getPocketPalette(num: number): 'green' | 'red' | 'black' {
  if (num === 0) return 'green';
  return RED_POCKETS.has(num) ? 'red' : 'black';
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return [canvas, ctx];
}

/**
 * Compute exact vertical height of the wheel surface for a ball at radial distance `r`
 * so the glossy ceramic ball rolls cleanly along the mahogany track, descends the sloped apron,
 * crosses the number rim, and rests inside the recessed pocket bed.
 */
function getWheelSurfaceY(r: number): number {
  if (r >= 2.04) {
    // Upper mahogany ball track groove
    const t = Math.min(1, (r - 2.04) / 0.12);
    return 0.172 + t * 0.022;
  }
  if (r >= 1.66) {
    // Sloped mahogany deflector apron
    const t = (r - 1.66) / (2.04 - 1.66);
    return -0.058 + t * (0.172 - -0.058);
  }
  if (r >= 1.35) {
    // Sloped number ring
    const t = (r - 1.35) / (1.66 - 1.35);
    return -0.14 + t * (-0.068 - -0.14);
  }
  // Recessed pocket trough
  return -0.185;
}

function buildRotorTextures(maxAnisotropy: number): RotorTextureSet {
  const S = 1024;
  const H = S / 2;
  const [cCan, cCtx] = createCanvas(S, S);
  const [bCan, bCtx] = createCanvas(S, S);
  const [rCan, rCtx] = createCanvas(S, S);
  const [mCan, mCtx] = createCanvas(S, S);

  // Fill deep obsidian base
  cCtx.fillStyle = '#0F1218';
  cCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#505050';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#686868';
  rCtx.fillRect(0, 0, S, S);
  mCtx.fillStyle = '#202020';
  mCtx.fillRect(0, 0, S, S);

  const pxForR = (r: number) => (r / ROTOR_OUTER_R) * H;
  const rOuterPx = pxForR(1.635);
  const rStepPx = pxForR(1.348);
  const rInnerPx = pxForR(1.055);
  const rTextPx = pxForR(1.494);

  for (let i = 0; i < POCKET_COUNT; i += 1) {
    const num = EUROPEAN_WHEEL_ORDER[i];
    const startA = i * SLICE_ANGLE;
    const endA = (i + 1) * SLICE_ANGLE;
    const midA = (startA + endA) / 2;
    const palette = getPocketPalette(num);

    // Outer number ring enamel sector
    const numFill =
      palette === 'green' ? '#166844' : palette === 'red' ? '#A31E2D' : '#151820';
    const bedFill =
      palette === 'green' ? '#104D32' : palette === 'red' ? '#791420' : '#0E1016';

    // Number band
    cCtx.beginPath();
    cCtx.arc(H, H, rOuterPx, startA, endA);
    cCtx.arc(H, H, rStepPx, endA, startA, true);
    cCtx.closePath();
    cCtx.fillStyle = numFill;
    cCtx.fill();

    // Recessed pocket bed
    cCtx.beginPath();
    cCtx.arc(H, H, rStepPx, startA, endA);
    cCtx.arc(H, H, rInnerPx, endA, startA, true);
    cCtx.closePath();
    cCtx.fillStyle = bedFill;
    cCtx.fill();

    // Bump / roughness / metalness for enamel sectors
    bCtx.beginPath();
    bCtx.arc(H, H, rOuterPx, startA, endA);
    bCtx.arc(H, H, rStepPx, endA, startA, true);
    bCtx.closePath();
    bCtx.fillStyle = '#808080';
    bCtx.fill();

    bCtx.beginPath();
    bCtx.arc(H, H, rStepPx, startA, endA);
    bCtx.arc(H, H, rInnerPx, endA, startA, true);
    bCtx.closePath();
    bCtx.fillStyle = '#383838';
    bCtx.fill();

    // Satin lacquered enamel roughness (~0.30 on number band, ~0.48 in pocket trough)
    rCtx.beginPath();
    rCtx.arc(H, H, rOuterPx, startA, endA);
    rCtx.arc(H, H, rStepPx, endA, startA, true);
    rCtx.closePath();
    rCtx.fillStyle = '#4E4E4E';
    rCtx.fill();

    rCtx.beginPath();
    rCtx.arc(H, H, rStepPx, startA, endA);
    rCtx.arc(H, H, rInnerPx, endA, startA, true);
    rCtx.closePath();
    rCtx.fillStyle = '#7A7A7A';
    rCtx.fill();

    // Crisp radial champagne-gold divider fret lines on texture
    const x1 = H + Math.cos(startA) * rInnerPx;
    const y1 = H + Math.sin(startA) * rInnerPx;
    const x2 = H + Math.cos(startA) * rOuterPx;
    const y2 = H + Math.sin(startA) * rOuterPx;

    for (const [ctx, stroke, lw] of [
      [cCtx, '#E6B23C', 3.4],
      [bCtx, '#F0F0F0', 4.2],
      [rCtx, '#2E2E2E', 4.0],
      [mCtx, '#F5F5F5', 4.2],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }

    // Crisp porcelain numeral oriented upright when at front of wheel (worldAngle = +PI/2)
    const tx = H + Math.cos(midA) * rTextPx;
    const ty = H + Math.sin(midA) * rTextPx;

    cCtx.save();
    cCtx.translate(tx, ty);
    cCtx.rotate(midA - Math.PI / 2);
    cCtx.font = '700 39px "Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, sans-serif';
    cCtx.textAlign = 'center';
    cCtx.textBaseline = 'middle';
    // Subtle dark drop ink for contrast
    cCtx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    cCtx.fillText(String(num), 0, 2);
    cCtx.fillStyle = '#F4F5F7';
    cCtx.fillText(String(num), 0, 0);
    cCtx.restore();

    // Slight embossed relief on numerals in bump & roughness maps
    bCtx.save();
    bCtx.translate(tx, ty);
    bCtx.rotate(midA - Math.PI / 2);
    bCtx.font = '700 39px "Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, sans-serif';
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillStyle = '#D4D4D4';
    bCtx.fillText(String(num), 0, 0);
    bCtx.restore();

    rCtx.save();
    rCtx.translate(tx, ty);
    rCtx.rotate(midA - Math.PI / 2);
    rCtx.font = '700 39px "Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, sans-serif';
    rCtx.textAlign = 'center';
    rCtx.textBaseline = 'middle';
    rCtx.fillStyle = '#383838';
    rCtx.fillText(String(num), 0, 0);
    rCtx.restore();
  }

  // Subtle radial shading vignette across enamel band for machined depth
  const shadeGrad = cCtx.createRadialGradient(H, H, rInnerPx, H, H, rOuterPx);
  shadeGrad.addColorStop(0, 'rgba(0, 0, 0, 0.34)');
  shadeGrad.addColorStop(0.42, 'rgba(0, 0, 0, 0.04)');
  shadeGrad.addColorStop(0.5, 'rgba(255, 240, 200, 0.06)');
  shadeGrad.addColorStop(0.92, 'rgba(255, 255, 255, 0.02)');
  shadeGrad.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
  cCtx.fillStyle = shadeGrad;
  cCtx.beginPath();
  cCtx.arc(H, H, rOuterPx, 0, TWO_PI);
  cCtx.arc(H, H, rInnerPx, TWO_PI, 0, true);
  cCtx.fill();

  // Concentric brushed-gold border rings (outer edge, number-pocket step, inner pocket wall)
  const rings: readonly [number, number][] = [
    [rOuterPx - 3, 7],
    [rStepPx, 8],
    [rInnerPx + 3, 7],
  ];
  for (const [rad, lw] of rings) {
    for (const [ctx, stroke] of [
      [cCtx, '#E6B23C'],
      [bCtx, '#FFFFFF'],
      [rCtx, '#282828'],
      [mCtx, '#FAFAFA'],
    ] as const) {
      ctx.beginPath();
      ctx.arc(H, H, rad, 0, TWO_PI);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.anisotropy = maxAnisotropy;

  const metalnessMap = new THREE.CanvasTexture(mCan);
  metalnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap, metalnessMap };
}

/** Procedural dark turned mahogany / lacquered ebony wood grain for the outer wheel bowl */
function buildMahoganyTextures(maxAnisotropy: number): WoodTextureSet {
  const W = 512;
  const H = 512;
  const [cCan, cCtx] = createCanvas(W, H);
  const [bCan, bCtx] = createCanvas(W, H);
  const [rCan, rCtx] = createCanvas(W, H);

  // Deep espresso-mahogany / lacquered ebony base
  const grad = cCtx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#120C0A');
  grad.addColorStop(0.28, '#261410');
  grad.addColorStop(0.55, '#1B0F0C');
  grad.addColorStop(0.82, '#2B1611');
  grad.addColorStop(1, '#100B0A');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, W, H);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#383838'; // glossy lacquered wood (~0.22 roughness)
  rCtx.fillRect(0, 0, W, H);

  // Turned horizontal lathe wood grain streaks
  for (let y = 0; y < H; y += 2) {
    const wave = Math.sin(y * 0.085) * 0.5 + Math.sin(y * 0.23 + 1.4) * 0.3 + Math.cos(y * 0.51) * 0.2;
    const warmAlpha = Math.max(0, wave) * 0.16;
    const darkAlpha = Math.max(0, -wave) * 0.24;

    if (warmAlpha > 0.01) {
      cCtx.fillStyle = `rgba(116, 54, 32, ${warmAlpha.toFixed(3)})`;
      cCtx.fillRect(0, y, W, 2);
      bCtx.fillStyle = `rgba(255, 255, 255, ${(warmAlpha * 0.25).toFixed(3)})`;
      bCtx.fillRect(0, y, W, 2);
      rCtx.fillStyle = `rgba(90, 90, 90, ${(warmAlpha * 0.35).toFixed(3)})`;
      rCtx.fillRect(0, y, W, 2);
    } else if (darkAlpha > 0.01) {
      cCtx.fillStyle = `rgba(6, 4, 4, ${darkAlpha.toFixed(3)})`;
      cCtx.fillRect(0, y, W, 2);
      bCtx.fillStyle = `rgba(0, 0, 0, ${(darkAlpha * 0.22).toFixed(3)})`;
      bCtx.fillRect(0, y, W, 2);
    }
  }

  // Subtle burl shimmer waves across circumference
  for (let i = 0; i < 28; i += 1) {
    const y0 = (i / 28) * H;
    cCtx.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const yy = y0 + Math.sin((x / W) * TWO_PI * 2 + i * 0.7) * 6;
      if (x === 0) cCtx.moveTo(x, yy);
      else cCtx.lineTo(x, yy);
    }
    cCtx.strokeStyle = i % 2 === 0 ? 'rgba(138, 68, 38, 0.09)' : 'rgba(10, 6, 6, 0.18)';
    cCtx.lineWidth = 2.4;
    cCtx.stroke();
  }

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 1);
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 1);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(3, 1);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

function buildContactShadowTexture(): THREE.CanvasTexture {
  const S = 256;
  const [canvas, ctx] = createCanvas(S, S);
  const grad = ctx.createRadialGradient(S / 2, S / 2, S * 0.14, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
  grad.addColorStop(0.62, 'rgba(0, 0, 0, 0.42)');
  grad.addColorStop(0.86, 'rgba(0, 0, 0, 0.10)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Graceful 2D fallback when WebGL is unavailable, preserving spin lifecycle callbacks */
function RouletteStageFallback({
  targetIndex,
  spinTrigger,
  spinning,
  onBallDrop,
  onSpinComplete,
}: {
  targetIndex: number;
  spinTrigger: number;
  spinning: boolean;
  onBallDrop?: () => void;
  onSpinComplete?: () => void;
}) {
  const num = EUROPEAN_WHEEL_ORDER[targetIndex] ?? 0;
  const palette = getPocketPalette(num);
  const lastTriggerRef = useRef<number>(spinTrigger);
  const dropCbRef = useRef(onBallDrop);
  const doneCbRef = useRef(onSpinComplete);
  dropCbRef.current = onBallDrop;
  doneCbRef.current = onSpinComplete;

  useEffect(() => {
    if (spinTrigger <= 0 || spinTrigger === lastTriggerRef.current) return;
    lastTriggerRef.current = spinTrigger;
    const tDrop = window.setTimeout(() => dropCbRef.current?.(), 900);
    const tDone = window.setTimeout(() => doneCbRef.current?.(), 1400);
    return () => {
      window.clearTimeout(tDrop);
      window.clearTimeout(tDone);
    };
  }, [spinTrigger]);

  return (
    <div className="flex h-full w-full items-center justify-center">
      <div
        className={[
          'relative flex h-52 w-52 flex-col items-center justify-center rounded-full border-4 border-[#E6B23C]/55 bg-[#141110] transition-transform duration-700',
          spinning ? 'animate-spin' : '',
        ].join(' ')}
      >
        <div
          className={[
            'flex h-36 w-36 flex-col items-center justify-center rounded-full border border-[#E6B23C]/40',
            palette === 'green'
              ? 'bg-[#166844]'
              : palette === 'red'
                ? 'bg-[#A31E2D]'
                : 'bg-[#151820]',
          ].join(' ')}
        >
          <span className="font-mono-num text-4xl font-bold text-[#F4F5F7]">
            {spinning ? '••' : num}
          </span>
          <span className="mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-[#E6B23C]">
            {spinning ? 'SPINNING' : palette.toUpperCase()}
          </span>
        </div>
      </div>
    </div>
  );
}

export function ThreeRouletteStage({
  targetIndex,
  spinTrigger,
  spinning,
  outcome = null,
  onBallDrop,
  onSpinComplete,
  className,
}: ThreeRouletteStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const onBallDropRef = useRef(onBallDrop);
  const onSpinCompleteRef = useRef(onSpinComplete);
  onBallDropRef.current = onBallDrop;
  onSpinCompleteRef.current = onSpinComplete;

  const safeTargetIndex = ((targetIndex % POCKET_COUNT) + POCKET_COUNT) % POCKET_COUNT;
  const initialWheelYaw = (safeTargetIndex + 0.5) * SLICE_ANGLE - Math.PI / 2;

  const animRef = useRef({
    wheelYaw: initialWheelYaw,
    ballWorldAngle: Math.PI / 2,
    ballRadius: POCKET_BED_R,
    ballHopY: 0,
    isSpinning: false,
    spinStart: 0,
    spinDuration: SPIN_DURATION_MS,
    startWheelYaw: initialWheelYaw,
    targetWheelYaw: initialWheelYaw,
    startBallAngle: Math.PI / 2,
    dropBallAngle: Math.PI / 2,
    dropNotified: false,
    targetIndex: safeTargetIndex,
    highlightIndex: safeTargetIndex as number | null,
    outcome,
    lastTrigger: spinTrigger,
    pointerX: 0,
    pointerY: 0,
    smoothPointerX: 0,
    smoothPointerY: 0,
  });

  // Sync props and launch physically continuous counter-rotating spin when spinTrigger increments
  useEffect(() => {
    const s = animRef.current;
    s.outcome = outcome;

    if (spinTrigger > 0 && spinTrigger !== s.lastTrigger) {
      s.lastTrigger = spinTrigger;
      const idx = ((targetIndex % POCKET_COUNT) + POCKET_COUNT) % POCKET_COUNT;
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      const duration = reducedMotion ? SPIN_DURATION_REDUCED_MS : SPIN_DURATION_MS;
      const midTheta = (idx + 0.5) * SLICE_ANGLE;

      // Aim final resting pocket cleanly toward the foreground camera spotlight (+PI/2 ± 0.34 rad)
      const frontAngle = Math.PI / 2 + (Math.random() - 0.5) * 0.68;
      const desiredYawMod = (((midTheta - frontAngle) % TWO_PI) + TWO_PI) % TWO_PI;
      const currentYawMod = ((s.wheelYaw % TWO_PI) + TWO_PI) % TWO_PI;

      // Rotor turns clockwise (wheelYaw decreasing) by 3..4 full revolutions
      let cwRemainder = currentYawMod - desiredYawMod;
      if (cwRemainder <= 0) cwRemainder += TWO_PI;
      const fullRotorTurns = reducedMotion ? 1 : 3;
      const targetWheelYaw = s.wheelYaw - (fullRotorTurns * TWO_PI + cwRemainder);

      // Compute exact world angle of the winning pocket at t = 0.76 (when ball enters pocket ring)
      const dropFrac = 0.76;
      const wheelEaseAtDrop = 1 - Math.pow(1 - dropFrac, 3.6);
      const wheelYawAtDrop = s.wheelYaw + (targetWheelYaw - s.wheelYaw) * wheelEaseAtDrop;
      const pocketAngleAtDrop = midTheta - wheelYawAtDrop;

      // Ball counter-rotates rapidly (world angle decreasing) and arrives at exact pocketAngleAtDrop at t = 0.76
      const minBallTurns = reducedMotion ? 2 : 6;
      let dropBallAngle = pocketAngleAtDrop;
      while (dropBallAngle > s.ballWorldAngle - minBallTurns * TWO_PI) {
        dropBallAngle -= TWO_PI;
      }

      s.isSpinning = true;
      s.spinStart = performance.now();
      s.spinDuration = duration;
      s.startWheelYaw = s.wheelYaw;
      s.targetWheelYaw = targetWheelYaw;
      s.startBallAngle = s.ballWorldAngle;
      s.dropBallAngle = dropBallAngle;
      s.dropNotified = false;
      s.targetIndex = idx;
      s.highlightIndex = null;
    } else if (!spinning && !s.isSpinning) {
      s.targetIndex = safeTargetIndex;
      s.highlightIndex = safeTargetIndex;
    }
  }, [outcome, safeTargetIndex, spinTrigger, spinning, targetIndex]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      setWebglFailed(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const scene = new THREE.Scene();

    // Dramatic angled 3/4 luxury studio camera (fov: 34)
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 45);
    const camLookTarget = new THREE.Vector3(0, -0.14, 0.04);

    // PMREM RoomEnvironment studio reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.04;
    roomEnv.dispose();
    pmrem.dispose();

    // Swiss Luxury Studio Lighting Stack (warm champagne key + cool titanium fill + burnished gold rim)
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.55);
    keyLight.position.set(4.2, 6.8, 4.8);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xaec2dc, 0.85);
    fillLight.position.set(-5.0, 3.2, 3.6);
    scene.add(fillLight);

    const goldRim = new THREE.PointLight(0xe6b23c, 5.4, 18, 1.5);
    goldRim.position.set(0.5, 3.0, -4.6);
    scene.add(goldRim);

    const pocketSpot = new THREE.PointLight(0xfff6e5, 2.1, 12, 1.7);
    pocketSpot.position.set(0, 2.1, 3.1);
    scene.add(pocketSpot);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const rotorTex = buildRotorTextures(maxAnisotropy);
    const woodTex = buildMahoganyTextures(maxAnisotropy);
    const shadowTex = buildContactShadowTexture();

    // Disposables tracker for deterministic full GPU cleanup
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    // Shared Swiss Luxury PBR material library
    const mahoganyMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: woodTex.map,
        bumpMap: woodTex.bumpMap,
        bumpScale: 0.015,
        roughnessMap: woodTex.roughnessMap,
        roughness: 0.92,
        metalness: 0.06,
        clearcoat: 0.78,
        clearcoatRoughness: 0.13,
        envMapIntensity: 1.25,
      }),
    );

    const champagneGoldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        metalness: 0.95,
        roughness: 0.21,
        clearcoat: 0.35,
        clearcoatRoughness: 0.16,
        envMapIntensity: 1.45,
      }),
    );

    const satinBrassMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9a438,
        metalness: 0.94,
        roughness: 0.27,
        envMapIntensity: 1.35,
      }),
    );

    const darkTitaniumMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x181c24,
        metalness: 0.74,
        roughness: 0.38,
        envMapIntensity: 1.15,
      }),
    );

    const obsidianConeMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x12151c,
        metalness: 0.52,
        roughness: 0.34,
        clearcoat: 0.45,
        clearcoatRoughness: 0.22,
        envMapIntensity: 1.2,
      }),
    );

    const wheelRoot = new THREE.Group();
    wheelRoot.name = 'europeanRouletteWheel';
    scene.add(wheelRoot);

    // 1. Sculpted Turned Mahogany / Ebony Outer Bowl (LatheGeometry)
    const bowlProfile = [
      new THREE.Vector2(1.62, -0.44),
      new THREE.Vector2(2.14, -0.44),
      new THREE.Vector2(2.38, -0.41),
      new THREE.Vector2(2.55, -0.18),
      new THREE.Vector2(2.60, 0.14),
      new THREE.Vector2(2.54, 0.36),
      new THREE.Vector2(2.40, 0.445),
      new THREE.Vector2(2.26, 0.41),
      new THREE.Vector2(2.22, 0.255),
      new THREE.Vector2(2.15, 0.192),
      new THREE.Vector2(2.04, 0.172),
      new THREE.Vector2(1.85, 0.056),
      new THREE.Vector2(1.66, -0.058),
      new THREE.Vector2(1.62, -0.26),
      new THREE.Vector2(1.62, -0.44),
    ];
    const bowlGeo = trackGeo(new THREE.LatheGeometry(bowlProfile, 96));
    const bowlMesh = new THREE.Mesh(bowlGeo, mahoganyMat);
    bowlMesh.name = 'turnedMahoganyBowl';
    wheelRoot.add(bowlMesh);

    // Brushed Dark-Titanium Plinth Skirt beneath outer bowl
    const plinthGeo = trackGeo(new THREE.CylinderGeometry(2.36, 2.46, 0.12, 80));
    const plinthMesh = new THREE.Mesh(plinthGeo, darkTitaniumMat);
    plinthMesh.position.y = -0.49;
    plinthMesh.name = 'titaniumWheelPlinth';
    wheelRoot.add(plinthMesh);

    // Precision Champagne-Gold Trim Rings on Outer Bowl & Track Lip
    const outerLipRingGeo = trackGeo(new THREE.TorusGeometry(2.41, 0.022, 16, 96));
    const outerLipRing = new THREE.Mesh(outerLipRingGeo, champagneGoldMat);
    outerLipRing.rotation.x = Math.PI / 2;
    outerLipRing.position.y = 0.438;
    outerLipRing.name = 'outerGoldBezelRing';
    wheelRoot.add(outerLipRing);

    const trackLipRingGeo = trackGeo(new THREE.TorusGeometry(2.04, 0.015, 12, 96));
    const trackLipRing = new THREE.Mesh(trackLipRingGeo, satinBrassMat);
    trackLipRing.rotation.x = Math.PI / 2;
    trackLipRing.position.y = 0.176;
    wheelRoot.add(trackLipRing);

    const apronCollarGeo = trackGeo(new THREE.TorusGeometry(1.66, 0.018, 12, 96));
    const apronCollar = new THREE.Mesh(apronCollarGeo, champagneGoldMat);
    apronCollar.rotation.x = Math.PI / 2;
    apronCollar.position.y = -0.054;
    wheelRoot.add(apronCollar);

    // 2. Eight Brushed Champagne-Gold Diamond "Canoe" Ball Deflectors on Sloped Apron
    const canoeShape = new THREE.Shape();
    canoeShape.moveTo(0, -0.095);
    canoeShape.lineTo(0.036, 0);
    canoeShape.lineTo(0, 0.095);
    canoeShape.lineTo(-0.036, 0);
    canoeShape.closePath();

    const canoeGeo = trackGeo(
      new THREE.ExtrudeGeometry(canoeShape, {
        depth: 0.026,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.01,
        bevelSegments: 2,
      }),
    );
    canoeGeo.center();
    // Orient flat diamond facing +Y (apron normal)
    canoeGeo.rotateX(-Math.PI / 2);

    const apronSlopeAngle = Math.atan2(0.172 - -0.058, 2.04 - 1.66); // ~0.544 rad
    const deflectorInst = new THREE.InstancedMesh(canoeGeo, champagneGoldMat, 8);
    deflectorInst.name = 'goldCanoeDeflectors';
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 8; i += 1) {
      const a = (i * Math.PI) / 4;
      const r = 1.88;
      const y = getWheelSurfaceY(r) + 0.018;
      dummy.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      // Orient radial tangent + match inward-sloping bowl apron normal; alternate tangential vs radial canoes
      dummy.rotation.set(0, -a, 0);
      dummy.rotateZ(apronSlopeAngle);
      if (i % 2 === 1) {
        dummy.rotateY(Math.PI / 2);
      }
      dummy.updateMatrix();
      deflectorInst.setMatrixAt(i, dummy.matrix);
    }
    deflectorInst.instanceMatrix.needsUpdate = true;
    wheelRoot.add(deflectorInst);

    // 3. Rotating 37-Pocket European Wheel Rotor Assembly
    const rotorGroup = new THREE.Group();
    rotorGroup.name = 'europeanWheelRotor';
    wheelRoot.add(rotorGroup);

    // Profile ordered outer->inner (dx < 0) so LatheGeometry normals (+dy, -dx) point upward (+Y)
    const rotorProfile = [
      new THREE.Vector2(1.635, -0.068),
      new THREE.Vector2(1.352, -0.14),
      new THREE.Vector2(1.335, -0.185),
      new THREE.Vector2(1.055, -0.185),
    ];
    const rotorGeo = trackGeo(new THREE.LatheGeometry(rotorProfile, POCKET_COUNT * 3));

    // Planar top-down radial UV mapping aligning CanvasTexture angle `theta` 1:1 with XZ polar angle
    const rPos = rotorGeo.attributes.position;
    const rUv = rotorGeo.attributes.uv;
    for (let i = 0; i < rPos.count; i += 1) {
      const px = rPos.getX(i);
      const pz = rPos.getZ(i);
      rUv.setXY(i, 0.5 + px / (2 * ROTOR_OUTER_R), 0.5 - pz / (2 * ROTOR_OUTER_R));
    }
    rUv.needsUpdate = true;

    const rotorMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: rotorTex.map,
        bumpMap: rotorTex.bumpMap,
        bumpScale: 0.022,
        roughnessMap: rotorTex.roughnessMap,
        roughness: 1.0,
        metalnessMap: rotorTex.metalnessMap,
        metalness: 1.0,
        envMapIntensity: 1.25,
      }),
    );
    const rotorMesh = new THREE.Mesh(rotorGeo, rotorMat);
    rotorMesh.name = 'pocketNumberRing';
    rotorGroup.add(rotorMesh);

    // 37 Physical 3D Brushed-Gold Pocket Divider Frets separating every pocket trough
    const fretGeo = trackGeo(new THREE.BoxGeometry(0.285, 0.056, 0.014));
    const fretInst = new THREE.InstancedMesh(fretGeo, champagneGoldMat, POCKET_COUNT);
    fretInst.name = 'pocketGoldFrets';
    for (let i = 0; i < POCKET_COUNT; i += 1) {
      const a = i * SLICE_ANGLE;
      const rMid = 1.202;
      dummy.position.set(Math.cos(a) * rMid, -0.157, Math.sin(a) * rMid);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fretInst.setMatrixAt(i, dummy.matrix);
    }
    fretInst.instanceMatrix.needsUpdate = true;
    rotorGroup.add(fretInst);

    // Subtle Architectural Winning-Pocket Gold Highlight Sector (rotates inside rotorGroup)
    const highlightGeo = trackGeo(new THREE.RingGeometry(1.075, 1.332, 6, 1, 0.008, SLICE_ANGLE - 0.016));
    highlightGeo.rotateX(Math.PI / 2); // Maps ring angle +theta directly to (cos(theta), 0, +sin(theta))
    const highlightMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe6b23c,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const highlightMesh = new THREE.Mesh(highlightGeo, highlightMat);
    highlightMesh.position.y = -0.181;
    highlightMesh.name = 'winningPocketHighlight';
    rotorGroup.add(highlightMesh);

    // Inner Recessed Sculpted Obsidian & Brass Cone (ordered outer->center so normals face +Y)
    const coneProfile = [
      new THREE.Vector2(1.06, -0.185),
      new THREE.Vector2(1.045, -0.135),
      new THREE.Vector2(0.84, -0.055),
      new THREE.Vector2(0.58, 0.065),
      new THREE.Vector2(0.35, 0.165),
      new THREE.Vector2(0.0, 0.18),
    ];
    const coneGeo = trackGeo(new THREE.LatheGeometry(coneProfile, 72));
    const coneMesh = new THREE.Mesh(coneGeo, obsidianConeMat);
    coneMesh.name = 'innerObsidianCone';
    rotorGroup.add(coneMesh);

    // Concentric Brushed-Gold Accent Rings inlaid on Inner Cone
    for (const [rRing, yRing, tube] of [
      [1.045, -0.132, 0.016],
      [0.74, -0.012, 0.011],
      [0.37, 0.162, 0.014],
    ] as const) {
      const ringGeo = trackGeo(new THREE.TorusGeometry(rRing, tube, 12, 72));
      const ring = new THREE.Mesh(ringGeo, satinBrassMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = yRing;
      rotorGroup.add(ring);
    }

    // 4. Sculpted 8-Spoke Brushed-Brass Center Turret with Finial Cap
    const turretProfile = [
      new THREE.Vector2(0.0, 0.16),
      new THREE.Vector2(0.34, 0.16),
      new THREE.Vector2(0.32, 0.21),
      new THREE.Vector2(0.24, 0.25),
      new THREE.Vector2(0.165, 0.37),
      new THREE.Vector2(0.235, 0.45),
      new THREE.Vector2(0.24, 0.535),
      new THREE.Vector2(0.195, 0.59),
      new THREE.Vector2(0.105, 0.655),
      new THREE.Vector2(0.145, 0.735),
      new THREE.Vector2(0.11, 0.81),
      new THREE.Vector2(0.045, 0.865),
      new THREE.Vector2(0.0, 0.89),
    ];
    const turretGeo = trackGeo(new THREE.LatheGeometry(turretProfile, 64));
    const turretMesh = new THREE.Mesh(turretGeo, champagneGoldMat);
    turretMesh.name = 'brassCenterTurret';
    rotorGroup.add(turretMesh);

    // 8 Radial Brushed-Brass Spokes + Outer Turned Finial Knobs
    const spokeRodGeo = trackGeo(new THREE.CylinderGeometry(0.02, 0.031, 0.56, 16));
    spokeRodGeo.rotateZ(-Math.PI / 2); // Align along +X
    const spokeKnobGeo = trackGeo(new THREE.SphereGeometry(0.052, 20, 16));
    const spokeCollarGeo = trackGeo(new THREE.CylinderGeometry(0.038, 0.038, 0.026, 16));
    spokeCollarGeo.rotateZ(-Math.PI / 2);

    const spokeRods = new THREE.InstancedMesh(spokeRodGeo, satinBrassMat, 8);
    const spokeKnobs = new THREE.InstancedMesh(spokeKnobGeo, champagneGoldMat, 8);
    const spokeCollars = new THREE.InstancedMesh(spokeCollarGeo, champagneGoldMat, 8);
    spokeRods.name = 'turretEightSpokes';

    for (let i = 0; i < 8; i += 1) {
      const a = (i * Math.PI) / 4;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const ySpoke = 0.49;

      dummy.position.set(cosA * 0.48, ySpoke, sinA * 0.48);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      spokeRods.setMatrixAt(i, dummy.matrix);

      dummy.position.set(cosA * 0.77, ySpoke, sinA * 0.77);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      spokeKnobs.setMatrixAt(i, dummy.matrix);

      dummy.position.set(cosA * 0.715, ySpoke, sinA * 0.715);
      dummy.rotation.set(0, -a, 0);
      dummy.updateMatrix();
      spokeCollars.setMatrixAt(i, dummy.matrix);
    }
    spokeRods.instanceMatrix.needsUpdate = true;
    spokeKnobs.instanceMatrix.needsUpdate = true;
    spokeCollars.instanceMatrix.needsUpdate = true;
    rotorGroup.add(spokeRods, spokeKnobs, spokeCollars);

    // 5. Glossy Ivory Ceramic Roulette Ball + Contact Shadow
    const ballGeo = trackGeo(new THREE.SphereGeometry(BALL_RADIUS, 28, 22));
    const ballMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xf7f3ea,
        roughness: 0.08,
        metalness: 0.02,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.55,
      }),
    );
    const ballMesh = new THREE.Mesh(ballGeo, ballMat);
    ballMesh.name = 'ivoryCeramicBall';
    wheelRoot.add(ballMesh);

    const ballShadowGeo = trackGeo(new THREE.PlaneGeometry(0.22, 0.22));
    const ballShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.62,
      }),
    );
    const ballShadow = new THREE.Mesh(ballShadowGeo, ballShadowMat);
    ballShadow.rotation.x = -Math.PI / 2;
    wheelRoot.add(ballShadow);

    // 6. Grounding Contact Shadow & Subtle Architectural Brass Base Hairline
    const floorShadowGeo = trackGeo(new THREE.PlaneGeometry(6.3, 6.3));
    const floorShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
      }),
    );
    const floorShadow = new THREE.Mesh(floorShadowGeo, floorShadowMat);
    floorShadow.rotation.x = -Math.PI / 2;
    floorShadow.position.y = -0.555;
    scene.add(floorShadow);

    const plinthHairlineGeo = trackGeo(new THREE.RingGeometry(2.54, 2.575, 96));
    const plinthHairlineMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe6b23c,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const plinthHairline = new THREE.Mesh(plinthHairlineGeo, plinthHairlineMat);
    plinthHairline.rotation.x = -Math.PI / 2;
    plinthHairline.position.y = -0.55;
    scene.add(plinthHairline);

    // Responsive 3/4 framing without clipping across wide & compact viewports
    let baseCamDist = 7.4;
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);

      const aspect = w / h;
      camera.aspect = aspect;
      // Guarantee full 2.60-radius outer mahogany bowl + plinth skirt stay cleanly framed with top/bottom breathing room
      baseCamDist = Math.max(7.85, 9.95 / Math.max(0.72, aspect));
      camera.position.set(0, baseCamDist * 0.62, baseCamDist * 0.785);
      camera.lookAt(camLookTarget);
      camera.updateProjectionMatrix();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const onPointerMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      animRef.current.pointerX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      animRef.current.pointerY = ((ev.clientY - rect.top) / rect.height) * 2 - 1;
    };
    const onPointerLeave = () => {
      animRef.current.pointerX = 0;
      animRef.current.pointerY = 0;
    };
    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglFailed(true);
    };

    container.addEventListener('pointermove', onPointerMove, { passive: true });
    container.addEventListener('pointerleave', onPointerLeave, { passive: true });
    canvas.addEventListener('webglcontextlost', onContextLost, false);

    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let rafId: number | null = null;
    const clockStart = performance.now();
    let prevTime = clockStart;

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      const elapsed = (now - clockStart) / 1000;
      const reducedMotion = Boolean(reducedMotionQuery?.matches);
      const s = animRef.current;

      // Smooth pointer hover parallax
      const pDamp = 1 - Math.exp(-dt * 6.5);
      s.smoothPointerX += (s.pointerX - s.smoothPointerX) * pDamp;
      s.smoothPointerY += (s.pointerY - s.smoothPointerY) * pDamp;

      if (s.isSpinning) {
        const rawT = (now - s.spinStart) / s.spinDuration;
        const t = Math.max(0, Math.min(1, rawT));
        const wheelEase = 1 - Math.pow(1 - t, 3.6);
        s.wheelYaw = s.startWheelYaw + (s.targetWheelYaw - s.startWheelYaw) * wheelEase;

        const dropFrac = 0.76;
        if (t < dropFrac) {
          const u = t / dropFrac;
          const ballEase = 1 - Math.pow(1 - u, 3.35);
          s.ballWorldAngle = s.startBallAngle + (s.dropBallAngle - s.startBallAngle) * ballEase;

          // Hold outer mahogany track until u = 0.56, then spiral inward across deflectors into pocket bed
          if (u < 0.56) {
            s.ballRadius = TRACK_BALL_R;
            s.ballHopY = 0;
          } else {
            const descentT = (u - 0.56) / 0.44;
            // Smooth S-curve descent down sloped apron
            const spiralCurve = descentT * descentT * (3 - 2 * descentT);
            s.ballRadius = TRACK_BALL_R - (TRACK_BALL_R - POCKET_BED_R) * spiralCurve;
            // Subtle crisp deflector micro-hop as ball crosses brass canoes (descentT ~ 0.35..0.75)
            const deflectorHop =
              descentT > 0.25 && descentT < 0.82
                ? Math.abs(Math.sin(((descentT - 0.25) / 0.57) * Math.PI * 2)) * 0.042 * (1 - descentT * 0.4)
                : 0;
            s.ballHopY = reducedMotion ? 0 : deflectorHop;
          }
        } else {
          if (!s.dropNotified) {
            s.dropNotified = true;
            onBallDropRef.current?.();
          }
          // Pocket settle phase: ball locked to exact winning pocket with cushioned fret bounce
          const settleT = (t - dropFrac) / (1 - dropFrac);
          const damp = 1 - settleT;
          const midTheta = (s.targetIndex + 0.5) * SLICE_ANGLE;
          const exactPocketWorld = midTheta - s.wheelYaw;
          const fretJitter = reducedMotion ? 0 : Math.sin(settleT * Math.PI * 3.5) * damp * 0.026;
          s.ballWorldAngle = exactPocketWorld + fretJitter;
          s.ballRadius = POCKET_BED_R + (reducedMotion ? 0 : Math.abs(Math.sin(settleT * Math.PI * 2.5)) * damp * 0.032);
          s.ballHopY = reducedMotion ? 0 : Math.abs(Math.sin(settleT * Math.PI * 2.5)) * damp * 0.058;
        }

        if (rawT >= 1) {
          s.isSpinning = false;
          s.wheelYaw = s.targetWheelYaw;
          s.highlightIndex = s.targetIndex;
          const midTheta = (s.targetIndex + 0.5) * SLICE_ANGLE;
          s.ballWorldAngle = midTheta - s.wheelYaw;
          s.ballRadius = POCKET_BED_R;
          s.ballHopY = 0;
          onSpinCompleteRef.current?.();
        }
      } else {
        // Gentle Monaco showroom rotation when idle
        if (!reducedMotion) {
          s.wheelYaw -= dt * 0.14;
        }
        const activeIdx = s.highlightIndex ?? s.targetIndex;
        const midTheta = (activeIdx + 0.5) * SLICE_ANGLE;
        s.ballWorldAngle = midTheta - s.wheelYaw;
        s.ballRadius = POCKET_BED_R;
        s.ballHopY = 0;
      }

      // Apply rotor yaw
      rotorGroup.rotation.y = s.wheelYaw;

      // Update glossy ivory ball position & subtle contact shadow
      const bx = Math.cos(s.ballWorldAngle) * s.ballRadius;
      const bz = Math.sin(s.ballWorldAngle) * s.ballRadius;
      const surfY = getWheelSurfaceY(s.ballRadius);
      ballMesh.position.set(bx, surfY + BALL_RADIUS + s.ballHopY, bz);

      ballShadow.position.set(bx, surfY + 0.005, bz);
      const hopNorm = Math.min(1, s.ballHopY / 0.06);
      const shadowScale = 1 - hopNorm * 0.25;
      ballShadow.scale.set(shadowScale, shadowScale, 1);
      ballShadowMat.opacity = 0.62 * (1 - hopNorm * 0.45);

      // Winning pocket architectural highlight sector (rotates with rotorGroup)
      if (!s.isSpinning && s.highlightIndex !== null) {
        // RingGeometry rotated +PI/2 around X spans polar angle [0, SLICE_ANGLE]; rotating Y by -startAngle aligns with pocket i
        highlightMesh.rotation.y = -(s.highlightIndex * SLICE_ANGLE);
        const pulse = s.outcome === 'win' ? 0.34 + Math.sin(elapsed * 3.4) * 0.08 : 0.22;
        highlightMat.opacity += (pulse - highlightMat.opacity) * (1 - Math.exp(-dt * 8));
      } else {
        highlightMat.opacity += (0 - highlightMat.opacity) * (1 - Math.exp(-dt * 12));
      }

      // Subtle luxury studio camera hover parallax
      const parX = reducedMotion ? 0 : s.smoothPointerX * 0.42;
      const parY = reducedMotion ? 0 : -s.smoothPointerY * 0.24;
      camera.position.set(
        parX,
        baseCamDist * 0.62 + parY,
        baseCamDist * 0.785,
      );
      camera.lookAt(camLookTarget);

      // Subtle warm rim modulation when spinning or winning
      const targetRim = s.isSpinning ? 6.4 : s.outcome === 'win' ? 6.8 : 5.2;
      goldRim.intensity += (targetRim - goldRim.intensity) * (1 - Math.exp(-dt * 5));

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();

      rotorTex.map.dispose();
      rotorTex.bumpMap.dispose();
      rotorTex.roughnessMap.dispose();
      rotorTex.metalnessMap.dispose();
      woodTex.map.dispose();
      woodTex.bumpMap.dispose();
      woodTex.roughnessMap.dispose();
      shadowTex.dispose();

      envRT.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  if (webglFailed) {
    return (
      <div className={['relative overflow-hidden', className ?? ''].join(' ')}>
        <RouletteStageFallback
          targetIndex={safeTargetIndex}
          spinTrigger={spinTrigger}
          spinning={spinning}
          onBallDrop={onBallDrop}
          onSpinComplete={onSpinComplete}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      aria-label="Interactive 3D European Single-Zero Roulette Wheel"
      className={['relative select-none overflow-hidden', className ?? ''].join(' ')}
    />
  );
}

export default ThreeRouletteStage;
