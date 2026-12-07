import { useEffect, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type CrashStagePhase = 'idle' | 'flying' | 'ejected' | 'crashed';

export interface CrashTelemetrySnapshot {
  flightId: number;
  phase: CrashStagePhase;
  elapsed: number;
  mult: number;
  rawMult: number;
  autoEject: number;
}

export interface ThreeCrashStageProps {
  /** Current flight lifecycle phase */
  phase: CrashStagePhase;
  /** FHE sealed auto-eject target multiplier */
  autoEject: number;
  /** Current displayed multiplier */
  liveMult: number;
  /** Mutable high-frequency ref read directly by the WebGL loop for smooth 60fps extrusion */
  telemetryRef: RefObject<CrashTelemetrySnapshot>;
  /** Exponential curve growth rate matching CrashGame (default 0.148) */
  growthRate?: number;
  /** Optional container className */
  className?: string;
}

const DEFAULT_GROWTH_RATE = 0.148;
const CURVE_SEGMENTS = 64;
const TUBE_RADIAL_SEGMENTS = 8;
const X_MIN = -3.45;
const X_MAX = 3.35;
const Y_MIN = 0.0;
const Y_MAX = 3.55;
const FLOOR_Y = -0.22;
const MAX_SPARKS = 56;
const SHARD_COUNT = 32;

const COLOR_GOLD = new THREE.Color(0xe6b23c);
const COLOR_GOLD_BRIGHT = new THREE.Color(0xf7dda0);
const COLOR_EMERALD = new THREE.Color(0x34d399);
const COLOR_CRIMSON = new THREE.Color(0xd13b4f);
const COLOR_OBSIDIAN = new THREE.Color(0x1b202c);
const COLOR_SLATE_MUTED = new THREE.Color(0x636c7e);

interface SparkParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  vrx: number;
  vry: number;
  life: number;
  maxLife: number;
  size: number;
}

interface ShardParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  sx: number;
  sy: number;
  sz: number;
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return [canvas, ctx];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** Procedural recessed architectural obsidian-titanium vault floor grid texture */
function buildVaultFloorTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const S = 512;
  const [cCan, cCtx] = createCanvas(S, S);
  const [rCan, rCtx] = createCanvas(S, S);

  cCtx.fillStyle = '#0F131C';
  cCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#6A6A6A';
  rCtx.fillRect(0, 0, S, S);

  // Subtle recessed architectural tile gradient
  const tileGrad = cCtx.createLinearGradient(0, 0, S, S);
  tileGrad.addColorStop(0, 'rgba(255, 255, 255, 0.025)');
  tileGrad.addColorStop(0.5, 'rgba(0, 0, 0, 0.0)');
  tileGrad.addColorStop(1, 'rgba(0, 0, 0, 0.06)');
  cCtx.fillStyle = tileGrad;
  cCtx.fillRect(4, 4, S - 8, S - 8);

  // Sub-grid fine titanium grooves (4x4 per tile)
  cCtx.strokeStyle = 'rgba(255, 255, 255, 0.042)';
  cCtx.lineWidth = 1.5;
  rCtx.strokeStyle = '#9C9C9C';
  rCtx.lineWidth = 2;
  const step = S / 4;
  for (let i = 1; i < 4; i += 1) {
    const p = i * step;
    cCtx.beginPath();
    cCtx.moveTo(p, 0);
    cCtx.lineTo(p, S);
    cCtx.moveTo(0, p);
    cCtx.lineTo(S, p);
    cCtx.stroke();

    rCtx.beginPath();
    rCtx.moveTo(p, 0);
    rCtx.lineTo(p, S);
    rCtx.moveTo(0, p);
    rCtx.lineTo(S, p);
    rCtx.stroke();
  }

  // Primary tile seam in crisp slate-brass accent
  cCtx.strokeStyle = 'rgba(230, 178, 60, 0.16)';
  cCtx.lineWidth = 2.5;
  cCtx.strokeRect(1, 1, S - 2, S - 2);

  // Precision brass crosshair at tile intersections
  cCtx.strokeStyle = 'rgba(230, 178, 60, 0.42)';
  cCtx.lineWidth = 2.5;
  cCtx.beginPath();
  cCtx.moveTo(0, 14);
  cCtx.lineTo(0, 0);
  cCtx.lineTo(14, 0);
  cCtx.moveTo(S - 14, 0);
  cCtx.lineTo(S, 0);
  cCtx.lineTo(S, 14);
  cCtx.stroke();

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(7, 7);
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(7, 7);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, roughnessMap };
}

/** Paint crisp altitude scale markings onto the left vertical telemetry monolith */
function paintAltitudeScaleTexture(ctx: CanvasRenderingContext2D, yMax: number) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.clearRect(0, 0, W, H);

  ctx.fillStyle = '#151A25';
  ctx.fillRect(0, 0, W, H);

  // Vertical recessed hairline rail
  ctx.strokeStyle = 'rgba(230, 178, 60, 0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W - 14, 18);
  ctx.lineTo(W - 14, H - 18);
  ctx.stroke();

  const ticks = 5;
  const topPad = 48;
  const botPad = 48;
  const span = H - topPad - botPad;

  ctx.font = '600 24px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  for (let i = 0; i <= ticks; i += 1) {
    const frac = i / ticks;
    const y = H - botPad - frac * span;
    const val = 1 + (yMax - 1) * frac;

    ctx.strokeStyle = i === 0 ? 'rgba(230, 178, 60, 0.7)' : 'rgba(230, 178, 60, 0.45)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(W - 32, y);
    ctx.lineTo(W - 8, y);
    ctx.stroke();

    ctx.fillStyle = i === 0 ? '#E6B23C' : '#9AA3B5';
    const label = val >= 10 ? `${val.toFixed(0)}x` : `${val.toFixed(1)}x`;
    ctx.fillText(label, W - 40, y);

    if (i < ticks) {
      const midY = y - span / (ticks * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(W - 22, midY);
      ctx.lineTo(W - 10, midY);
      ctx.stroke();
    }
  }
}

/** Paint etched metallic FHE auto-eject tag mounted on the 3D horizontal target plane */
function paintTargetTagTexture(
  ctx: CanvasRenderingContext2D,
  autoEject: number,
  phase: CrashStagePhase,
) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.clearRect(0, 0, W, H);

  const isEjected = phase === 'ejected';
  const isCrashed = phase === 'crashed';

  drawRoundedRect(ctx, 4, 4, W - 8, H - 8, 14);
  ctx.fillStyle = isEjected ? '#10241E' : '#141822';
  ctx.fill();

  ctx.lineWidth = 3;
  ctx.strokeStyle = isEjected
    ? '#34D399'
    : isCrashed
      ? 'rgba(142, 149, 165, 0.35)'
      : 'rgba(230, 178, 60, 0.78)';
  ctx.stroke();

  // Left accent bar
  ctx.fillStyle = isEjected ? '#34D399' : isCrashed ? '#636C7E' : '#E6B23C';
  ctx.fillRect(14, 16, 6, H - 32);

  ctx.font = '600 22px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = isEjected ? '#34D399' : isCrashed ? '#8E95A5' : '#E6B23C';
  const prefix = isEjected ? 'EJECTED' : 'SEALED';
  ctx.fillText(prefix, 32, H / 2 + 1);

  ctx.font = '700 28px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.fillStyle = isEjected ? '#F4F5F7' : isCrashed ? '#9AA3B5' : '#F4F5F7';
  ctx.fillText(`${autoEject.toFixed(2)}x`, W - 22, H / 2 + 1);
}

/** Pre-allocate index buffer and attributes for dynamic 3D trajectory tube (zero per-frame GC) */
function createDynamicTubeGeometry(segments: number, radialSegments: number): THREE.BufferGeometry {
  const vertCount = (segments + 1) * (radialSegments + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let i = 0; i <= segments; i += 1) {
    const u = i / segments;
    for (let j = 0; j <= radialSegments; j += 1) {
      const v = j / radialSegments;
      const idx = i * (radialSegments + 1) + j;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < segments; i += 1) {
    for (let j = 0; j < radialSegments; j += 1) {
      const a = i * (radialSegments + 1) + j;
      const b = (i + 1) * (radialSegments + 1) + j;
      const c = (i + 1) * (radialSegments + 1) + (j + 1);
      const d = i * (radialSegments + 1) + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** Pre-allocate dynamic translucent curtain geometry beneath the trajectory ribbon */
function createDynamicCurtainGeometry(segments: number): THREE.BufferGeometry {
  const vertCount = (segments + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i <= segments; i += 1) {
    const u = i / segments;
    uvs[i * 4] = u;
    uvs[i * 4 + 1] = 1; // top edge at curve
    uvs[i * 4 + 2] = u;
    uvs[i * 4 + 3] = 0; // bottom edge on floor
    if (i < segments) {
      const a = i * 2;
      const b = i * 2 + 1;
      const c = (i + 1) * 2;
      const d = (i + 1) * 2 + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** Graceful 2D luxury canvas fallback when WebGL is unavailable */
function CrashStageFallback({
  phase,
  autoEject,
  telemetryRef,
  growthRate,
}: {
  phase: CrashStagePhase;
  autoEject: number;
  telemetryRef: RefObject<CrashTelemetrySnapshot>;
  growthRate: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (canvas && container) {
        const rect = container.getBoundingClientRect();
        const width = Math.max(240, Math.floor(rect.width));
        const height = Math.max(180, Math.floor(rect.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (
          canvas.width !== Math.floor(width * dpr) ||
          canvas.height !== Math.floor(height * dpr)
        ) {
          canvas.width = Math.floor(width * dpr);
          canvas.height = Math.floor(height * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, width, height);

          const snap = telemetryRef.current;
          const padLeft = 52;
          const padRight = 24;
          const padTop = 26;
          const padBottom = 30;
          const plotW = Math.max(60, width - padLeft - padRight);
          const plotH = Math.max(60, height - padTop - padBottom);
          const maxTime = Math.max(6.5, snap.elapsed * 1.15);
          const yMax = Math.max(
            2.6,
            snap.mult * 1.25,
            Math.min(autoEject * 1.22, Math.max(snap.mult * 2.2, 4.5)),
          );
          const xOf = (t: number) => padLeft + (t / maxTime) * plotW;
          const yOf = (m: number) =>
            padTop + plotH - Math.min(1.04, Math.max(0, (m - 1) / (yMax - 1))) * plotH;

          // Subtle grid
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
          ctx.lineWidth = 1;
          for (let i = 0; i <= 4; i += 1) {
            const y = yOf(1 + ((yMax - 1) * i) / 4);
            ctx.beginPath();
            ctx.moveTo(padLeft, y);
            ctx.lineTo(width - padRight, y);
            ctx.stroke();
          }

          // Target line
          if (autoEject <= yMax * 1.02) {
            const ty = yOf(autoEject);
            ctx.save();
            ctx.setLineDash([6, 5]);
            ctx.strokeStyle =
              phase === 'ejected' ? 'rgba(52, 211, 153, 0.85)' : 'rgba(230, 178, 60, 0.65)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(padLeft, ty);
            ctx.lineTo(width - padRight, ty);
            ctx.stroke();
            ctx.restore();
          }

          // Curve
          if (snap.phase !== 'idle' && snap.elapsed > 0.01) {
            const color =
              snap.phase === 'crashed'
                ? '#D13B4F'
                : snap.phase === 'ejected'
                  ? '#34D399'
                  : '#E6B23C';
            ctx.strokeStyle = color;
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(xOf(0), yOf(1));
            for (let i = 1; i <= 60; i += 1) {
              const t = (snap.elapsed * i) / 60;
              const m = Math.min(snap.rawMult, Math.exp(growthRate * t));
              ctx.lineTo(xOf(t), yOf(m));
            }
            ctx.stroke();
          }

          ctx.restore();
        }
      }
      rafId = window.requestAnimationFrame(draw);
    };
    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [autoEject, growthRate, phase, telemetryRef]);

  return (
    <div ref={containerRef} className="relative h-full w-full">
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}

export function ThreeCrashStage({
  phase,
  autoEject,
  liveMult,
  telemetryRef,
  growthRate = DEFAULT_GROWTH_RATE,
  className,
}: ThreeCrashStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const propsRef = useRef({ phase, autoEject, liveMult, growthRate });
  propsRef.current = { phase, autoEject, liveMult, growthRate };

  const tagPainterRef = useRef<((target: number, p: CrashStagePhase) => void) | null>(null);

  useEffect(() => {
    tagPainterRef.current?.(autoEject, phase);
  }, [autoEject, phase]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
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
    renderer.toneMappingExposure = 1.16;
    renderer.setClearColor(0x0b0e14, 1);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0e14);
    scene.fog = new THREE.FogExp2(0x0b0e14, 0.044);

    // Dramatic angled 3D perspective telemetry camera
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 65);
    const camLookTarget = new THREE.Vector3(0.04, 1.54, -0.32);

    // Full RoomEnvironment PMREM studio reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.14;
    roomEnv.dispose();
    pmrem.dispose();

    // Swiss Luxury Architectural Lighting Stack
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.35);
    keyLight.position.set(3.8, 7.4, 5.8);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x9ab4d6, 0.95);
    fillLight.position.set(-5.6, 3.4, 4.4);
    scene.add(fillLight);

    const vaultRim = new THREE.PointLight(0xe6b23c, 5.4, 24, 1.45);
    vaultRim.position.set(0.2, 4.6, -5.8);
    scene.add(vaultRim);

    const prismBeacon = new THREE.PointLight(0xe6b23c, 4.2, 6.2, 1.6);
    prismBeacon.position.set(X_MIN, 0.4, 0.35);
    scene.add(prismBeacon);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const floorTex = buildVaultFloorTextures(maxAnisotropy);

    // Track all GPU resources for deterministic disposal on unmount
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [floorTex.map, floorTex.roughnessMap];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    // Shared Swiss Luxury PBR Material Kit
    const brushedTitaniumMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x202634,
        metalness: 0.84,
        roughness: 0.34,
        envMapIntensity: 1.2,
      }),
    );

    const darkGraphiteMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x151923,
        metalness: 0.72,
        roughness: 0.44,
        envMapIntensity: 1.0,
      }),
    );

    const walnutAccentMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x241914,
        metalness: 0.08,
        roughness: 0.32,
        clearcoat: 0.65,
        clearcoatRoughness: 0.18,
        envMapIntensity: 1.1,
      }),
    );

    const champagneGoldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        metalness: 0.94,
        roughness: 0.2,
        clearcoat: 0.35,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.5,
      }),
    );

    const satinBrassMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xcf9b32,
        metalness: 0.9,
        roughness: 0.29,
        envMapIntensity: 1.35,
      }),
    );

    // 1. Recessed Architectural Floor Grid Receding into Depth
    const floorGeo = trackGeo(new THREE.PlaneGeometry(30, 28));
    const floorMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: floorTex.map,
        roughnessMap: floorTex.roughnessMap,
        roughness: 0.72,
        metalness: 0.45,
        envMapIntensity: 1.05,
      }),
    );
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(0, FLOOR_Y, -4.5);
    floorMesh.name = 'recessedArchitecturalFloor';
    scene.add(floorMesh);

    // Parallel brass runway rails on the chamber floor framing the trajectory corridor
    const runwayRailGeo = trackGeo(new THREE.BoxGeometry(8.6, 0.025, 0.04));
    for (const rz of [-1.05, 1.05]) {
      const rail = new THREE.Mesh(runwayRailGeo, satinBrassMat);
      rail.position.set(0, FLOOR_Y + 0.015, rz);
      scene.add(rail);
    }

    // Transverse floor time graduation bars (InstancedMesh)
    const floorTickGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.012, 2.02));
    const floorTickCount = 11;
    const floorTickInst = new THREE.InstancedMesh(floorTickGeo, darkGraphiteMat, floorTickCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < floorTickCount; i += 1) {
      const fx = X_MIN + (i / (floorTickCount - 1)) * (X_MAX - X_MIN);
      dummy.position.set(fx, FLOOR_Y + 0.01, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      floorTickInst.setMatrixAt(i, dummy.matrix);
    }
    floorTickInst.instanceMatrix.needsUpdate = true;
    scene.add(floorTickInst);

    // 2. Receding Architectural Vault Gantry Ribs
    const ribSideGeo = trackGeo(new RoundedBoxGeometry(0.36, 5.6, 0.34, 2, 0.04));
    const ribBeamGeo = trackGeo(new RoundedBoxGeometry(10.8, 0.32, 0.34, 2, 0.04));
    const ribBrassInlayGeo = trackGeo(new THREE.BoxGeometry(0.035, 5.1, 0.035));
    const ribZs = [-2.2, -4.5, -6.8, -9.1];

    for (let i = 0; i < ribZs.length; i += 1) {
      const rz = ribZs[i];
      const ribGroup = new THREE.Group();
      ribGroup.position.z = rz;
      ribGroup.name = `vaultArchitecturalRib_${i}`;

      const leftCol = new THREE.Mesh(ribSideGeo, darkGraphiteMat);
      leftCol.position.set(-5.25, 2.55, 0);
      const rightCol = new THREE.Mesh(ribSideGeo, darkGraphiteMat);
      rightCol.position.set(5.25, 2.55, 0);
      const topBeam = new THREE.Mesh(ribBeamGeo, darkGraphiteMat);
      topBeam.position.set(0, 5.2, 0);

      const leftInlay = new THREE.Mesh(ribBrassInlayGeo, satinBrassMat);
      leftInlay.position.set(-5.06, 2.5, 0.16);
      const rightInlay = new THREE.Mesh(ribBrassInlayGeo, satinBrassMat);
      rightInlay.position.set(5.06, 2.5, 0.16);

      ribGroup.add(leftCol, rightCol, topBeam, leftInlay, rightInlay);
      scene.add(ribGroup);
    }

    // 3. Vertical Altitude Scale Pillars (Left & Right Telemetry Monoliths)
    const pillarLeftX = X_MIN - 0.56;
    const pillarRightX = X_MAX + 0.56;
    const pillarZ = -0.16;
    const pillarGeo = trackGeo(new RoundedBoxGeometry(0.32, 4.18, 0.34, 3, 0.04));
    const pillarPlinthGeo = trackGeo(new RoundedBoxGeometry(0.56, 0.24, 0.54, 3, 0.04));
    const pillarCapGeo = trackGeo(new RoundedBoxGeometry(0.42, 0.11, 0.42, 3, 0.025));

    for (const [px, name] of [
      [pillarLeftX, 'leftAltitudePillar'],
      [pillarRightX, 'rightAltitudePillar'],
    ] as const) {
      const pGroup = new THREE.Group();
      pGroup.position.set(px, 0, pillarZ);
      pGroup.name = name;

      const shaft = new THREE.Mesh(pillarGeo, brushedTitaniumMat);
      shaft.position.y = 1.88;
      const plinth = new THREE.Mesh(pillarPlinthGeo, walnutAccentMat);
      plinth.position.y = FLOOR_Y + 0.12;
      const plinthTrim = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.58, 0.032, 0.56)),
        champagneGoldMat,
      );
      plinthTrim.position.y = FLOOR_Y + 0.25;
      const cap = new THREE.Mesh(pillarCapGeo, champagneGoldMat);
      cap.position.y = 3.98;

      pGroup.add(shaft, plinth, plinthTrim, cap);
      scene.add(pGroup);
    }

    // Instanced machined brass altitude graduation ticks along both pillars
    const altTickGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.024, 0.05));
    const altTicksPerSide = 13;
    const altTickInst = new THREE.InstancedMesh(altTickGeo, satinBrassMat, altTicksPerSide * 2);
    for (let i = 0; i < altTicksPerSide; i += 1) {
      const ty = Y_MIN + (i / (altTicksPerSide - 1)) * Y_MAX;
      const isMajor = i % 3 === 0;
      const sx = isMajor ? 1.35 : 0.72;

      dummy.position.set(pillarLeftX + 0.22, ty, pillarZ + 0.06);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(sx, 1, 1);
      dummy.updateMatrix();
      altTickInst.setMatrixAt(i * 2, dummy.matrix);

      dummy.position.set(pillarRightX - 0.22, ty, pillarZ + 0.06);
      dummy.scale.set(sx, 1, 1);
      dummy.updateMatrix();
      altTickInst.setMatrixAt(i * 2 + 1, dummy.matrix);
    }
    altTickInst.instanceMatrix.needsUpdate = true;
    scene.add(altTickInst);

    // Dynamic high-DPI altitude readout strip on the front of the left monolith
    const [scaleCan, scaleCtx] = createCanvas(160, 640);
    paintAltitudeScaleTexture(scaleCtx, 4.5);
    const scaleTex = new THREE.CanvasTexture(scaleCan);
    scaleTex.colorSpace = THREE.SRGBColorSpace;
    scaleTex.anisotropy = maxAnisotropy;
    textures.push(scaleTex);
    const scalePlateGeo = trackGeo(new THREE.PlaneGeometry(0.28, 3.85));
    const scalePlateMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: scaleTex,
        roughness: 0.36,
        metalness: 0.35,
        envMapIntensity: 0.9,
      }),
    );
    const scalePlate = new THREE.Mesh(scalePlateGeo, scalePlateMat);
    scalePlate.position.set(pillarLeftX, 1.78, pillarZ + 0.175);
    scene.add(scalePlate);

    // Ground launch plinth pedestal at origin (X_MIN, FLOOR_Y, 0)
    const launchBaseGeo = trackGeo(new THREE.CylinderGeometry(0.26, 0.34, 0.16, 6));
    const launchBase = new THREE.Mesh(launchBaseGeo, brushedTitaniumMat);
    launchBase.position.set(X_MIN, FLOOR_Y + 0.08, 0);
    scene.add(launchBase);

    const launchRingGeo = trackGeo(new THREE.TorusGeometry(0.22, 0.022, 10, 6));
    const launchRing = new THREE.Mesh(launchRingGeo, champagneGoldMat);
    launchRing.rotation.x = Math.PI / 2;
    launchRing.position.set(X_MIN, FLOOR_Y + 0.17, 0);
    scene.add(launchRing);

    // 4. Dynamic 3D Metallic Champagne-Gold Trajectory Tube + Translucent Golden Curtain
    const tubeGeo = trackGeo(createDynamicTubeGeometry(CURVE_SEGMENTS, TUBE_RADIAL_SEGMENTS));
    const tubeMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        emissive: 0x8f6214,
        emissiveIntensity: 0.42,
        metalness: 0.92,
        roughness: 0.18,
        clearcoat: 0.55,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.55,
      }),
    );
    const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    tubeMesh.frustumCulled = false;
    tubeMesh.visible = false;
    tubeMesh.name = 'metallicTrajectoryTube';
    scene.add(tubeMesh);

    const curtainUniforms = {
      uColorTop: { value: new THREE.Color(0xe6b23c) },
      uColorBot: { value: new THREE.Color(0x523910) },
      uOpacity: { value: 0.32 },
      uTime: { value: 0 },
    };
    const curtainGeo = trackGeo(createDynamicCurtainGeometry(CURVE_SEGMENTS));
    const curtainMat = trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: curtainUniforms,
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uColorTop;
          uniform vec3 uColorBot;
          uniform float uOpacity;
          uniform float uTime;
          varying vec2 vUv;
          void main() {
            float yGrad = pow(max(0.0001, vUv.y), 1.85);
            float crest = smoothstep(0.86, 1.0, vUv.y) * 0.45;
            float vTick = smoothstep(0.95, 1.0, sin(vUv.x * 90.0) * 0.5 + 0.5) * 0.08 * yGrad;
            vec3 col = mix(uColorBot, uColorTop, yGrad) + uColorTop * crest;
            float alpha = (yGrad * uOpacity + crest * 0.22 + vTick) * smoothstep(0.0, 0.06, vUv.x);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );
    const curtainMesh = new THREE.Mesh(curtainGeo, curtainMat);
    curtainMesh.frustumCulled = false;
    curtainMesh.visible = false;
    curtainMesh.name = 'trajectoryGoldenCurtain';
    scene.add(curtainMesh);

    // Subtle idle blueprint ghost curve preview
    const ghostSegs = 28;
    const ghostPositions = new Float32Array((ghostSegs + 1) * 3);
    const ghostGeo = trackGeo(new THREE.BufferGeometry());
    ghostGeo.setAttribute('position', new THREE.BufferAttribute(ghostPositions, 3));
    const ghostMat = trackMat(
      new THREE.LineDashedMaterial({
        color: 0xe6b23c,
        transparent: true,
        opacity: 0.28,
        dashSize: 0.16,
        gapSize: 0.14,
      }),
    );
    const ghostLine = new THREE.Line(ghostGeo, ghostMat);
    ghostLine.frustumCulled = false;
    ghostLine.name = 'idleBlueprintCurve';
    scene.add(ghostLine);

    // 5. Spinning 3D Faceted Obsidian-and-Gold Cipher Prism + Specular Sparks
    const prismGroup = new THREE.Group();
    prismGroup.name = 'obsidianGoldCipherPrism';
    scene.add(prismGroup);

    const prismCoreGeo = trackGeo(new THREE.OctahedronGeometry(0.24, 0));
    prismCoreGeo.scale(0.82, 1.38, 0.82);
    const prismCoreMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x151a26,
        emissive: 0xe6b23c,
        emissiveIntensity: 0.34,
        metalness: 0.45,
        roughness: 0.14,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        flatShading: true,
        envMapIntensity: 1.5,
      }),
    );
    const prismCore = new THREE.Mesh(prismCoreGeo, prismCoreMat);
    prismCore.name = 'facetedObsidianCore';
    prismGroup.add(prismCore);

    // Machined champagne-gold wireframe bevel ribs hugging the faceted obsidian prism
    const prismEdgesGeo = trackGeo(new THREE.EdgesGeometry(prismCoreGeo));
    const prismEdgesMat = trackMat(
      new THREE.LineBasicMaterial({
        color: 0xf7dda0,
        transparent: true,
        opacity: 0.85,
      }),
    );
    const prismEdges = new THREE.LineSegments(prismEdgesGeo, prismEdgesMat);
    prismCore.add(prismEdges);

    // Counter-rotating hexagonal champagne-gold equatorial gyro collar
    const gyroCollarGeo = trackGeo(new THREE.TorusGeometry(0.275, 0.022, 8, 6));
    const gyroCollarMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        emissive: 0x996d1a,
        emissiveIntensity: 0.38,
        metalness: 0.95,
        roughness: 0.18,
        clearcoat: 0.4,
        envMapIntensity: 1.6,
      }),
    );
    const gyroCollar = new THREE.Mesh(gyroCollarGeo, gyroCollarMat);
    gyroCollar.rotation.x = Math.PI / 2;
    gyroCollar.name = 'goldPrismGyroCollar';
    prismGroup.add(gyroCollar);

    // Top and bottom precision champagne-gold apex finial caps
    const apexGeo = trackGeo(new THREE.ConeGeometry(0.075, 0.16, 4));
    const topApex = new THREE.Mesh(apexGeo, gyroCollarMat);
    topApex.position.y = 0.36;
    const botApex = new THREE.Mesh(apexGeo, gyroCollarMat);
    botApex.position.y = -0.36;
    botApex.rotation.z = Math.PI;
    prismGroup.add(topApex, botApex);

    // Trailing Specular Sparks (InstancedMesh of faceted micro-diamonds)
    const sparkGeo = trackGeo(new THREE.OctahedronGeometry(0.032, 0));
    const sparkMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
    );
    const sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    sparkInst.frustumCulled = false;
    sparkInst.name = 'cipherPrismSpecularSparks';
    const sparks: SparkParticle[] = [];
    for (let i = 0; i < MAX_SPARKS; i += 1) {
      sparks.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        vrx: 0,
        vry: 0,
        life: 0,
        maxLife: 0.5,
        size: 1,
      });
      dummy.position.set(0, -100, 0);
      dummy.scale.set(0.0001, 0.0001, 0.0001);
      dummy.updateMatrix();
      sparkInst.setMatrixAt(i, dummy.matrix);
      sparkInst.setColorAt(i, COLOR_GOLD_BRIGHT);
    }
    sparkInst.instanceMatrix.needsUpdate = true;
    if (sparkInst.instanceColor) sparkInst.instanceColor.needsUpdate = true;
    scene.add(sparkInst);

    const emitSpark = (
      x: number,
      y: number,
      tx: number,
      ty: number,
      color: THREE.Color,
      burst = false,
    ) => {
      const slot = sparks.findIndex((s) => !s.active);
      if (slot === -1) return;
      const spread = burst ? 3.2 : 0.72;
      const angle = Math.random() * Math.PI * 2;
      const speed = burst ? 1.2 + Math.random() * 2.2 : 0.55 + Math.random() * 0.95;
      sparks[slot] = {
        active: true,
        x: x + (Math.random() - 0.5) * 0.08,
        y: y + (Math.random() - 0.5) * 0.08,
        z: (Math.random() - 0.5) * 0.14,
        vx: burst ? Math.cos(angle) * speed : -tx * speed + (Math.random() - 0.5) * spread,
        vy: burst ? Math.sin(angle) * speed : -ty * speed + (Math.random() - 0.5) * spread,
        vz: (Math.random() - 0.5) * (burst ? 1.8 : 0.55),
        rx: Math.random() * Math.PI,
        ry: Math.random() * Math.PI,
        vrx: (Math.random() - 0.5) * 10,
        vry: (Math.random() - 0.5) * 10,
        life: 1,
        maxLife: burst ? 0.62 + Math.random() * 0.35 : 0.36 + Math.random() * 0.25,
        size: burst ? 0.9 + Math.random() * 0.85 : 0.65 + Math.random() * 0.65,
      };
      sparkInst.setColorAt(slot, color);
      if (sparkInst.instanceColor) sparkInst.instanceColor.needsUpdate = true;
    };

    // 6. 3D Horizontal Translucent Brass Target Plane & Laser Hairline at Sealed Auto-Eject
    const targetPlaneGroup = new THREE.Group();
    targetPlaneGroup.name = 'sealedAutoEjectTargetPlane';
    scene.add(targetPlaneGroup);

    const targetUniforms = {
      uColor: { value: new THREE.Color(0xe6b23c) },
      uOpacity: { value: 0.18 },
      uTime: { value: 0 },
    };
    const targetSheetGeo = trackGeo(new THREE.PlaneGeometry(7.35, 1.95));
    targetSheetGeo.rotateX(-Math.PI / 2);
    const targetSheetMat = trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: targetUniforms,
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          uniform float uTime;
          varying vec2 vUv;
          void main() {
            float edgeZ = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.78, 1.0, vUv.y));
            float centerLine = exp(-abs(vUv.y - 0.5) * 28.0) * 0.65;
            float hatch = smoothstep(0.92, 1.0, sin((vUv.x * 48.0 + vUv.y * 8.0) - uTime * 0.6) * 0.5 + 0.5) * 0.16;
            float alpha = (uOpacity * edgeZ + centerLine * 0.32 + hatch * edgeZ);
            gl_FragColor = vec4(uColor, alpha);
          }
        `,
      }),
    );
    const targetSheet = new THREE.Mesh(targetSheetGeo, targetSheetMat);
    targetPlaneGroup.add(targetSheet);

    // Crisp 3D Laser Hairlines (center trajectory plane + front/rear architectural beams)
    const laserMainGeo = trackGeo(new THREE.BoxGeometry(7.55, 0.022, 0.024));
    const laserEdgeGeo = trackGeo(new THREE.BoxGeometry(7.35, 0.014, 0.016));
    const laserBeamMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf7dda0,
        emissive: 0xe6b23c,
        emissiveIntensity: 1.35,
        metalness: 0.8,
        roughness: 0.2,
      }),
    );
    const laserCenter = new THREE.Mesh(laserMainGeo, laserBeamMat);
    const laserFront = new THREE.Mesh(laserEdgeGeo, laserBeamMat);
    laserFront.position.z = 0.96;
    const laserBack = new THREE.Mesh(laserEdgeGeo, laserBeamMat);
    laserBack.position.z = -0.96;
    targetPlaneGroup.add(laserCenter, laserFront, laserBack);

    // Machined brass clamping brackets sliding along the left & right altitude monoliths
    const clampGeo = trackGeo(new RoundedBoxGeometry(0.46, 0.12, 0.46, 2, 0.02));
    const leftClamp = new THREE.Mesh(clampGeo, champagneGoldMat);
    leftClamp.position.set(pillarLeftX, 0, pillarZ);
    const rightClamp = new THREE.Mesh(clampGeo, champagneGoldMat);
    rightClamp.position.set(pillarRightX, 0, pillarZ);
    targetPlaneGroup.add(leftClamp, rightClamp);

    // High-DPI etched metallic callout tag on the right target clamp
    const [tagCan, tagCtx] = createCanvas(320, 76);
    paintTargetTagTexture(tagCtx, propsRef.current.autoEject, propsRef.current.phase);
    const tagTex = new THREE.CanvasTexture(tagCan);
    tagTex.colorSpace = THREE.SRGBColorSpace;
    tagTex.anisotropy = maxAnisotropy;
    textures.push(tagTex);
    const tagGeo = trackGeo(new THREE.PlaneGeometry(1.36, 0.32));
    const tagMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: tagTex,
        transparent: true,
        depthWrite: false,
      }),
    );
    const tagPlate = new THREE.Mesh(tagGeo, tagMat);
    tagPlate.position.set(X_MAX - 0.62, 0.24, 0.14);
    targetPlaneGroup.add(tagPlate);

    tagPainterRef.current = (target: number, p: CrashStagePhase) => {
      paintTargetTagTexture(tagCtx, target, p);
      tagTex.needsUpdate = true;
    };

    // 7. Event Shockwave Ring (Emerald-Gold Eject Crossover OR Crimson Crash Ring)
    const impactRingGeo = trackGeo(new THREE.RingGeometry(0.18, 0.25, 36));
    const impactRingMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const impactRing = new THREE.Mesh(impactRingGeo, impactRingMat);
    impactRing.visible = false;
    scene.add(impactRing);

    // 8. Fractured Crimson & Obsidian Metallic Shards Pool (for Crash Shatter)
    const shardGeo = trackGeo(new THREE.TetrahedronGeometry(0.115, 0));
    const shardMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        metalness: 0.78,
        roughness: 0.24,
        clearcoat: 0.65,
        flatShading: true,
        envMapIntensity: 1.45,
      }),
    );
    const shardInst = new THREE.InstancedMesh(shardGeo, shardMat, SHARD_COUNT);
    shardInst.visible = false;
    shardInst.frustumCulled = false;
    shardInst.name = 'crashCrimsonMetallicShards';
    const shards: ShardParticle[] = [];
    for (let i = 0; i < SHARD_COUNT; i += 1) {
      shards.push({
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        vrz: 0,
        sx: 1,
        sy: 1,
        sz: 1,
      });
      const shade =
        i % 3 === 0 ? COLOR_CRIMSON : i % 3 === 1 ? COLOR_OBSIDIAN : COLOR_GOLD;
      shardInst.setColorAt(i, shade);
    }
    if (shardInst.instanceColor) shardInst.instanceColor.needsUpdate = true;
    scene.add(shardInst);

    // Responsive camera framing keeping pillars, floor grid, target plane & ascent balanced
    let baseCamDist = 9.4;
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);

      const aspect = w / h;
      camera.aspect = aspect;
      const vFovRad = THREE.MathUtils.degToRad(camera.fov);
      const fitHeight = 5.45 / (2 * Math.tan(vFovRad / 2));
      const fitWidth = 9.45 / (2 * Math.tan(vFovRad / 2) * Math.max(0.75, aspect));
      baseCamDist = Math.max(fitHeight, fitWidth) + 0.5;
      camera.position.set(-1.12, 2.38, baseCamDist);
      camera.lookAt(camLookTarget);
      camera.updateProjectionMatrix();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
    const onPointerMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = ((ev.clientY - rect.top) / rect.height) * 2 - 1;
    };
    const onPointerLeave = () => {
      pointer.x = 0;
      pointer.y = 0;
    };
    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglFailed(true);
    };

    container.addEventListener('pointermove', onPointerMove, { passive: true });
    container.addEventListener('pointerleave', onPointerLeave, { passive: true });
    canvas.addEventListener('webglcontextlost', onContextLost, false);

    // Pre-allocated curve sample workspace to avoid per-frame array churn
    const sampleXs = new Float32Array(CURVE_SEGMENTS + 1);
    const sampleYs = new Float32Array(CURVE_SEGMENTS + 1);
    const radialCos = new Float32Array(TUBE_RADIAL_SEGMENTS + 1);
    const radialSin = new Float32Array(TUBE_RADIAL_SEGMENTS + 1);
    for (let j = 0; j <= TUBE_RADIAL_SEGMENTS; j += 1) {
      const a = (j / TUBE_RADIAL_SEGMENTS) * Math.PI * 2;
      radialCos[j] = Math.cos(a);
      radialSin[j] = Math.sin(a);
    }

    let smoothMaxTime = 6.5;
    let smoothYMax = 4.5;
    let lastPaintedYMax = 4.5;
    let lastObservedPhase: CrashStagePhase = propsRef.current.phase;
    let lastObservedFlightId = telemetryRef.current?.flightId ?? 0;
    let sparkEmitAccum = 0;
    let impactRingLife = 0;
    let impactRingHorizontal = false;
    let crashShakeTime = 0;
    let shardsActive = false;
    let shardElapsed = 0;
    let prismSpinAngle = 0;
    const tmpColor = new THREE.Color();

    const triggerCrashShatter = (cx: number, cy: number, reducedMotion: boolean) => {
      shardsActive = true;
      shardElapsed = 0;
      shardInst.visible = true;
      for (let i = 0; i < SHARD_COUNT; i += 1) {
        const theta = Math.random() * Math.PI * 2;
        const phi = (Math.random() - 0.32) * Math.PI * 0.85;
        const spd = (reducedMotion ? 1.4 : 2.4) + Math.random() * (reducedMotion ? 1.8 : 4.2);
        shards[i] = {
          x: cx + (Math.random() - 0.5) * 0.14,
          y: cy + (Math.random() - 0.5) * 0.14,
          z: (Math.random() - 0.5) * 0.16,
          vx: Math.cos(theta) * Math.cos(phi) * spd,
          vy: Math.sin(phi) * spd + 1.5,
          vz: Math.sin(theta) * Math.cos(phi) * spd * 0.85,
          rx: Math.random() * Math.PI * 2,
          ry: Math.random() * Math.PI * 2,
          rz: Math.random() * Math.PI * 2,
          vrx: (Math.random() - 0.5) * 14,
          vry: (Math.random() - 0.5) * 14,
          vrz: (Math.random() - 0.5) * 14,
          sx: 0.65 + Math.random() * 1.15,
          sy: 0.45 + Math.random() * 1.35,
          sz: 0.4 + Math.random() * 0.9,
        };
      }

      impactRingLife = 1;
      impactRingHorizontal = false;
      impactRing.visible = true;
      impactRing.position.set(cx, cy, 0.04);
      impactRing.rotation.set(0, 0, 0);
      impactRingMat.color.copy(COLOR_CRIMSON);

      if (!reducedMotion) {
        crashShakeTime = 0.38;
      }
    };

    const triggerEjectPulse = (ex: number, ey: number) => {
      impactRingLife = 1;
      impactRingHorizontal = true;
      impactRing.visible = true;
      impactRing.position.set(ex, ey, 0);
      impactRing.rotation.set(-Math.PI / 2, 0, 0);
      impactRingMat.color.copy(COLOR_EMERALD);

      for (let i = 0; i < 22; i += 1) {
        emitSpark(ex, ey, 0, 0, i % 3 === 0 ? COLOR_GOLD_BRIGHT : COLOR_EMERALD, true);
      }
    };

    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let rafId: number | null = null;
    const startTs = performance.now();
    let prevTs = startTs;

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000));
      prevTs = now;
      const clockSec = (now - startTs) / 1000;
      const reducedMotion = Boolean(reducedMotionQuery?.matches);

      const snap = telemetryRef.current;
      const curFlightId = snap?.flightId ?? 0;
      const curPhase = snap?.phase ?? propsRef.current.phase;
      const curAutoEject = snap?.autoEject ?? propsRef.current.autoEject;
      const curElapsed = snap?.elapsed ?? 0;
      const curMult = snap?.rawMult ?? propsRef.current.liveMult;
      const gRate = propsRef.current.growthRate;

      // Dynamic axis bounds matching CrashGame proportions with buttery smoothing
      const desiredMaxTime = Math.max(6.5, curElapsed * 1.16);
      const desiredYMax = Math.max(
        2.6,
        curMult * 1.28,
        Math.min(curAutoEject * 1.24, Math.max(curMult * 2.25, 4.6)),
      );
      const axisDamp = 1 - Math.exp(-dt * 8.5);
      smoothMaxTime =
        curPhase === 'flying'
          ? Math.max(desiredMaxTime, smoothMaxTime + (desiredMaxTime - smoothMaxTime) * axisDamp)
          : smoothMaxTime + (desiredMaxTime - smoothMaxTime) * axisDamp;
      smoothYMax =
        curPhase === 'flying'
          ? Math.max(desiredYMax, smoothYMax + (desiredYMax - smoothYMax) * axisDamp)
          : smoothYMax + (desiredYMax - smoothYMax) * axisDamp;

      // Refresh left altitude pillar markings when scale shifts noticeably
      if (Math.abs(smoothYMax - lastPaintedYMax) > 0.16) {
        lastPaintedYMax = smoothYMax;
        paintAltitudeScaleTexture(scaleCtx, smoothYMax);
        scaleTex.needsUpdate = true;
      }

      const xOf = (t: number) => X_MIN + (t / smoothMaxTime) * (X_MAX - X_MIN);
      const yOf = (m: number) =>
        Y_MIN + Math.min(1.06, Math.max(0, (m - 1) / (smoothYMax - 1))) * (Y_MAX - Y_MIN);

      // Compute current curve tip & tangent
      let tipX = X_MIN;
      let tipY = Y_MIN + 0.24;
      let tanX = 0.85;
      let tanY = 0.52;

      const hasCurve = curPhase !== 'idle' && curElapsed > 0.012;
      if (hasCurve) {
        for (let i = 0; i <= CURVE_SEGMENTS; i += 1) {
          const t = (curElapsed * i) / CURVE_SEGMENTS;
          const m = Math.min(curMult, Math.exp(gRate * t));
          sampleXs[i] = xOf(t);
          sampleYs[i] = yOf(m);
        }
        tipX = sampleXs[CURVE_SEGMENTS];
        tipY = sampleYs[CURVE_SEGMENTS];

        const dtx = sampleXs[CURVE_SEGMENTS] - sampleXs[CURVE_SEGMENTS - 1];
        const dty = sampleYs[CURVE_SEGMENTS] - sampleYs[CURVE_SEGMENTS - 1];
        const len = Math.hypot(dtx, dty) || 1;
        tanX = dtx / len;
        tanY = dty / len;

        // Update pre-allocated 3D trajectory tube vertices in place
        const posAttr = tubeGeo.attributes.position as THREE.BufferAttribute;
        const normAttr = tubeGeo.attributes.normal as THREE.BufferAttribute;
        const posArr = posAttr.array as Float32Array;
        const normArr = normAttr.array as Float32Array;

        for (let i = 0; i <= CURVE_SEGMENTS; i += 1) {
          const px = sampleXs[i];
          const py = sampleYs[i];
          const iPrev = Math.max(0, i - 1);
          const iNext = Math.min(CURVE_SEGMENTS, i + 1);
          const segDx = sampleXs[iNext] - sampleXs[iPrev];
          const segDy = sampleYs[iNext] - sampleYs[iPrev];
          const segLen = Math.hypot(segDx, segDy) || 1;
          // Perpendicular unit normal in XY plane
          const nxXY = -segDy / segLen;
          const nyXY = segDx / segLen;
          const frac = i / CURVE_SEGMENTS;
          const radius = 0.025 + frac * 0.032;

          for (let j = 0; j <= TUBE_RADIAL_SEGMENTS; j += 1) {
            const c = radialCos[j];
            const s = radialSin[j];
            const vxNorm = nxXY * c;
            const vyNorm = nyXY * c;
            const vzNorm = s;

            const vIdx = (i * (TUBE_RADIAL_SEGMENTS + 1) + j) * 3;
            posArr[vIdx] = px + vxNorm * radius;
            posArr[vIdx + 1] = py + vyNorm * radius;
            posArr[vIdx + 2] = vzNorm * radius;

            normArr[vIdx] = vxNorm;
            normArr[vIdx + 1] = vyNorm;
            normArr[vIdx + 2] = vzNorm;
          }
        }
        posAttr.needsUpdate = true;
        normAttr.needsUpdate = true;
        tubeMesh.visible = true;

        // Update translucent golden curtain beneath curve
        const cPosAttr = curtainGeo.attributes.position as THREE.BufferAttribute;
        const cArr = cPosAttr.array as Float32Array;
        for (let i = 0; i <= CURVE_SEGMENTS; i += 1) {
          const topIdx = i * 6;
          cArr[topIdx] = sampleXs[i];
          cArr[topIdx + 1] = sampleYs[i];
          cArr[topIdx + 2] = -0.02;

          cArr[topIdx + 3] = sampleXs[i];
          cArr[topIdx + 4] = FLOOR_Y + 0.02;
          cArr[topIdx + 5] = -0.02;
        }
        cPosAttr.needsUpdate = true;
        curtainMesh.visible = true;
        ghostLine.visible = false;
      } else {
        tubeMesh.visible = false;
        curtainMesh.visible = false;
        ghostLine.visible = true;

        // Update idle ghost blueprint curve
        const gPosAttr = ghostGeo.attributes.position as THREE.BufferAttribute;
        const gArr = gPosAttr.array as Float32Array;
        const previewSpan = Math.min(smoothMaxTime * 0.78, Math.log(smoothYMax * 0.92) / gRate);
        for (let i = 0; i <= ghostSegs; i += 1) {
          const t = (previewSpan * i) / ghostSegs;
          const m = Math.exp(gRate * t);
          gArr[i * 3] = xOf(t);
          gArr[i * 3 + 1] = yOf(m);
          gArr[i * 3 + 2] = 0;
        }
        gPosAttr.needsUpdate = true;
        ghostLine.computeLineDistances();
      }

      // Detect phase or flight transitions for one-shot 3D choreography
      if (curPhase !== lastObservedPhase || curFlightId !== lastObservedFlightId) {
        if (curPhase === 'crashed') {
          triggerCrashShatter(tipX, tipY, reducedMotion);
        } else if (curPhase === 'ejected') {
          shardsActive = false;
          shardInst.visible = false;
          triggerEjectPulse(tipX, tipY);
        } else if (curPhase === 'flying' || curPhase === 'idle') {
          shardsActive = false;
          shardInst.visible = false;
        }
        lastObservedPhase = curPhase;
        lastObservedFlightId = curFlightId;
      }

      // Color & emissive modulation by flight state
      const stateLerp = 1 - Math.exp(-dt * 9);
      const targetMainColor =
        curPhase === 'crashed'
          ? COLOR_CRIMSON
          : curPhase === 'ejected'
            ? COLOR_EMERALD
            : COLOR_GOLD;

      tubeMat.color.lerp(targetMainColor, stateLerp);
      tubeMat.emissive.lerp(
        curPhase === 'crashed'
          ? tmpColor.setHex(0x6e1623)
          : curPhase === 'ejected'
            ? tmpColor.setHex(0x1b8f65)
            : tmpColor.setHex(0x8f6214),
        stateLerp,
      );
      curtainUniforms.uColorTop.value.lerp(targetMainColor, stateLerp);
      curtainUniforms.uColorBot.value.lerp(
        curPhase === 'crashed'
          ? tmpColor.setHex(0x3a0c14)
          : curPhase === 'ejected'
            ? tmpColor.setHex(0x0d3d2c)
            : tmpColor.setHex(0x47300d),
        stateLerp,
      );
      curtainUniforms.uTime.value = clockSec;

      // Update 3D Horizontal Sealed Auto-Eject Target Plane & Laser Hairline
      const targetVisible = curAutoEject <= smoothYMax * 1.04;
      targetPlaneGroup.visible = targetVisible;
      if (targetVisible) {
        const ty = yOf(curAutoEject);
        targetPlaneGroup.position.y = ty;

        // Anticipation glow as prism nears sealed target
        const proximity =
          curPhase === 'flying'
            ? Math.max(0, 1 - Math.abs(curAutoEject - curMult) / Math.max(0.35, curAutoEject * 0.25))
            : 0;

        const targetPlaneColor =
          curPhase === 'ejected'
            ? COLOR_EMERALD
            : curPhase === 'crashed'
              ? COLOR_SLATE_MUTED
              : COLOR_GOLD;

        targetUniforms.uColor.value.lerp(targetPlaneColor, stateLerp);
        targetUniforms.uOpacity.value =
          curPhase === 'ejected'
            ? 0.28
            : curPhase === 'crashed'
              ? 0.08
              : 0.16 + proximity * 0.14;
        targetUniforms.uTime.value = clockSec;

        laserBeamMat.emissive.lerp(targetPlaneColor, stateLerp);
        laserBeamMat.emissiveIntensity =
          curPhase === 'ejected'
            ? 2.1
            : curPhase === 'crashed'
              ? 0.25
              : 1.15 + proximity * 1.1;
      }

      // Update Spinning 3D Obsidian-and-Gold Cipher Prism
      if (curPhase === 'crashed') {
        prismGroup.visible = false;
      } else {
        prismGroup.visible = true;
        const bob =
          curPhase === 'idle' && !reducedMotion ? Math.sin(clockSec * 2.3) * 0.075 : 0;
        prismGroup.position.set(tipX, tipY + bob, 0);

        // Align prism thrust axis smoothly along instantaneous curve tangent
        const slopeAngle = hasCurve ? Math.atan2(tanY, tanX) - Math.PI / 2 : -0.32;
        prismGroup.rotation.z = slopeAngle;

        const spinSpeed =
          reducedMotion
            ? 0.4
            : curPhase === 'flying'
              ? 2.4 + Math.min(4.5, curMult * 0.45)
              : curPhase === 'ejected'
                ? 3.2
                : 1.05;
        prismSpinAngle += dt * spinSpeed;
        prismCore.rotation.y = prismSpinAngle;
        gyroCollar.rotation.z = -prismSpinAngle * 1.4;

        prismCoreMat.emissive.lerp(
          curPhase === 'ejected' ? COLOR_EMERALD : COLOR_GOLD,
          stateLerp,
        );
        prismCoreMat.emissiveIntensity =
          curPhase === 'ejected' ? 0.85 : curPhase === 'flying' ? 0.48 : 0.26;
        gyroCollarMat.color.lerp(
          curPhase === 'ejected' ? COLOR_EMERALD : COLOR_GOLD,
          stateLerp,
        );

        // Emit continuous specular trailing sparks while flying
        if (curPhase === 'flying' && !reducedMotion) {
          sparkEmitAccum += dt * (26 + Math.min(28, curMult * 3.5));
          while (sparkEmitAccum >= 1) {
            sparkEmitAccum -= 1;
            const sparkColor = Math.random() > 0.35 ? COLOR_GOLD_BRIGHT : COLOR_GOLD;
            emitSpark(tipX - tanX * 0.2, tipY - tanY * 0.2, tanX, tanY, sparkColor, false);
          }
        }
      }

      // Update dynamic Prism Beacon light
      prismBeacon.position.set(tipX, tipY, 0.45);
      prismBeacon.color.lerp(targetMainColor, stateLerp);
      const targetBeaconIntensity =
        curPhase === 'flying'
          ? 5.2
          : curPhase === 'ejected'
            ? 6.4
            : curPhase === 'crashed'
              ? Math.max(0, 7.5 * Math.exp(-shardElapsed * 2.8))
              : 2.6;
      prismBeacon.intensity += (targetBeaconIntensity - prismBeacon.intensity) * (1 - Math.exp(-dt * 8));

      // Update trailing specular sparks in one instanced batch
      let anySparkDirty = false;
      for (let i = 0; i < MAX_SPARKS; i += 1) {
        const sp = sparks[i];
        if (!sp.active) continue;
        anySparkDirty = true;
        sp.life -= dt / sp.maxLife;
        if (sp.life <= 0) {
          sp.active = false;
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0.0001, 0.0001, 0.0001);
          dummy.updateMatrix();
          sparkInst.setMatrixAt(i, dummy.matrix);
          continue;
        }
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.z += sp.vz * dt;
        sp.vx *= 1 - dt * 1.4;
        sp.vy *= 1 - dt * 1.4;
        sp.rx += sp.vrx * dt;
        sp.ry += sp.vry * dt;

        const sc = sp.size * Math.pow(sp.life, 0.7);
        dummy.position.set(sp.x, sp.y, sp.z);
        dummy.rotation.set(sp.rx, sp.ry, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        sparkInst.setMatrixAt(i, dummy.matrix);
      }
      if (anySparkDirty) {
        sparkInst.instanceMatrix.needsUpdate = true;
      }

      // Update fractured crimson metallic shards physics with chamber floor bounce
      if (shardsActive) {
        shardElapsed += dt;
        const fadeOut = shardElapsed > 1.8 ? Math.max(0, 1 - (shardElapsed - 1.8) / 1.4) : 1;
        for (let i = 0; i < SHARD_COUNT; i += 1) {
          const sh = shards[i];
          sh.vy -= 9.6 * dt;
          sh.x += sh.vx * dt;
          sh.y += sh.vy * dt;
          sh.z += sh.vz * dt;

          if (sh.y < FLOOR_Y + 0.06) {
            sh.y = FLOOR_Y + 0.06;
            sh.vy = Math.abs(sh.vy) * 0.34;
            sh.vx *= 0.76;
            sh.vz *= 0.76;
            sh.vrx *= 0.7;
            sh.vry *= 0.7;
            sh.vrz *= 0.7;
          }

          sh.rx += sh.vrx * dt;
          sh.ry += sh.vry * dt;
          sh.rz += sh.vrz * dt;

          const sc = Math.max(0.0001, fadeOut);
          dummy.position.set(sh.x, sh.y, sh.z);
          dummy.rotation.set(sh.rx, sh.ry, sh.rz);
          dummy.scale.set(sh.sx * sc, sh.sy * sc, sh.sz * sc);
          dummy.updateMatrix();
          shardInst.setMatrixAt(i, dummy.matrix);
        }
        shardInst.instanceMatrix.needsUpdate = true;
        if (fadeOut <= 0.001) {
          shardsActive = false;
          shardInst.visible = false;
        }
      }

      // Update event shockwave ring (eject crossover or crash burst)
      if (impactRingLife > 0) {
        impactRingLife = Math.max(0, impactRingLife - dt * 2.1);
        const inv = 1 - impactRingLife;
        const rScale = 1 + inv * (impactRingHorizontal ? 6.5 : 4.8);
        impactRing.scale.set(rScale, rScale, 1);
        impactRingMat.opacity = impactRingLife * 0.75;
        if (impactRingLife <= 0) {
          impactRing.visible = false;
        }
      }

      // Camera hover parallax + crisp damped crash micro-shake
      const pDamp = 1 - Math.exp(-dt * 6.0);
      pointer.sx += (pointer.x - pointer.sx) * pDamp;
      pointer.sy += (pointer.y - pointer.sy) * pDamp;
      const parX = reducedMotion ? 0 : pointer.sx * 0.42;
      const parY = reducedMotion ? 0 : -pointer.sy * 0.2;

      let shakeX = 0;
      let shakeY = 0;
      if (crashShakeTime > 0) {
        crashShakeTime = Math.max(0, crashShakeTime - dt);
        const progress = 1 - crashShakeTime / 0.38;
        const env = Math.exp(-progress * 4.5) * 0.16;
        shakeX = Math.sin(clockSec * 72) * env;
        shakeY = Math.cos(clockSec * 86) * env * 0.85;
      }

      // Subtle cinematic camera elevation drift as multiplier climbs
      const climbBoost =
        curPhase === 'flying' || curPhase === 'ejected'
          ? Math.min(0.45, Math.log(Math.max(1, curMult)) * 0.16)
          : 0;

      camera.position.set(
        -1.12 + parX + shakeX,
        2.38 + parY + climbBoost * 0.4 + shakeY,
        baseCamDist + climbBoost * 0.55,
      );
      camera.lookAt(camLookTarget.x + shakeX * 0.4, camLookTarget.y + climbBoost * 0.2, camLookTarget.z);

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
      tagPainterRef.current = null;

      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
      for (const tex of textures) tex.dispose();
      envRT.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, [telemetryRef]);

  if (webglFailed) {
    return (
      <div className={['relative overflow-hidden', className ?? ''].join(' ')}>
        <CrashStageFallback
          phase={phase}
          autoEject={autoEject}
          telemetryRef={telemetryRef}
          growthRate={growthRate}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      aria-label="Interactive 3D Architectural Telemetry Chamber for Sealed-Eject Crash"
      className={['relative select-none overflow-hidden', className ?? ''].join(' ')}
    />
  );
}

export default ThreeCrashStage;
