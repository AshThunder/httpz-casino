import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type MinesPhase = 'idle' | 'playing' | 'cashed' | 'busted';

export interface ThreeMinesStageProps {
  /** Current round lifecycle state */
  phase: MinesPhase;
  /** Sealed mine tile indices (0..24) */
  mines: ReadonlySet<number>;
  /** Safe tile indices cleared by the player (0..24) */
  revealed: ReadonlySet<number>;
  /** Tile index where the player detonated a mine, if busted */
  detonatedIndex: number | null;
  /** Triggered when clicking an interactive unrevealed tile */
  onTileClick: (index: number) => void;
  /** Optional wrapper className */
  className?: string;
}

const GRID_DIM = 5;
const TOTAL_TILES = GRID_DIM * GRID_DIM;
const CELL_PITCH = 1.04;
const TILE_SIZE = 0.83;
const TILE_HEIGHT = 0.145;
const HOVER_LIFT_Y = 0.08;

type TileVisualMode =
  | 'closed'
  | 'revealedGem'
  | 'detonatedMine'
  | 'hiddenMine'
  | 'unrevealedGem';

interface TileCapTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
}

interface PlinthTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface TileRig {
  index: number;
  row: number;
  col: number;
  x: number;
  z: number;
  hitProxy: THREE.Mesh;
  bezelMesh: THREE.Mesh;
  capGroup: THREE.Group;
  capAccentMesh: THREE.Mesh;
  gemGroup: THREE.Group;
  gemOuterMesh: THREE.Mesh;
  gemCoreMesh: THREE.Mesh;
  gemGirdleMesh: THREE.Mesh;
  mineGroup: THREE.Group;
  mineCoreMesh: THREE.Mesh;
  mineBeaconMesh: THREE.Mesh;
  shockRingMesh: THREE.Mesh;
  shockRingMat: THREE.MeshBasicMaterial;
  hoverProgress: number;
  openProgress: number;
  revealAnim: number;
  shockProgress: number;
  mode: TileVisualMode;
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return [canvas, ctx];
}

function createRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function createRoundedSquareShape(size: number, radius: number): THREE.Shape {
  const half = size / 2;
  const r = Math.min(radius, half * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-half + r, -half);
  shape.lineTo(half - r, -half);
  shape.quadraticCurveTo(half, -half, half, -half + r);
  shape.lineTo(half, half - r);
  shape.quadraticCurveTo(half, half, half - r, half);
  shape.lineTo(-half + r, half);
  shape.quadraticCurveTo(-half, half, -half, half - r);
  shape.lineTo(-half, -half + r);
  shape.quadraticCurveTo(-half, -half, -half + r, -half);
  return shape;
}

function createHollowFrameGeometry(
  outerSize: number,
  innerSize: number,
  outerRadius: number,
  innerRadius: number,
  depth: number,
  bevel = 0.006,
): THREE.BufferGeometry {
  const shape = createRoundedSquareShape(outerSize, outerRadius);
  const half = innerSize / 2;
  const r = Math.min(innerRadius, half * 0.45);
  const hole = new THREE.Path();
  hole.moveTo(-half + r, -half);
  hole.quadraticCurveTo(-half, -half, -half, -half + r);
  hole.lineTo(-half, half - r);
  hole.quadraticCurveTo(-half, half, -half + r, half);
  hole.lineTo(half - r, half);
  hole.quadraticCurveTo(half, half, half, half - r);
  hole.lineTo(half, -half + r);
  hole.quadraticCurveTo(half, -half, half - r, -half);
  hole.closePath();
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.center();
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** Procedural brushed titanium vault tile top cap with engraved Swiss geometric cipher mark */
function buildVaultCapTextures(maxAnisotropy: number): TileCapTextures {
  const S = 512;
  const C = S / 2;
  const [cCan, cCtx] = createCanvas(S, S);
  const [bCan, bCtx] = createCanvas(S, S);
  const [rCan, rCtx] = createCanvas(S, S);
  const [mCan, mCtx] = createCanvas(S, S);

  // Brushed titanium gunmetal gradient
  const grad = cCtx.createLinearGradient(0, 0, S, S);
  grad.addColorStop(0, '#2B3345');
  grad.addColorStop(0.5, '#232A39');
  grad.addColorStop(1, '#1A202D');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, S, S);

  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, S, S);

  rCtx.fillStyle = '#565656'; // ~0.34 brushed satin roughness
  rCtx.fillRect(0, 0, S, S);

  mCtx.fillStyle = '#DADADA'; // ~0.85 titanium metalness
  mCtx.fillRect(0, 0, S, S);

  // Fine horizontal machined micro-brush strokes
  for (let y = 0; y < S; y += 2) {
    const wave =
      Math.sin(y * 0.37) * 0.45 +
      Math.sin(y * 1.13 + 0.8) * 0.3 +
      Math.cos(y * 2.41) * 0.25;
    if (wave > 0) {
      cCtx.fillStyle = `rgba(244, 245, 247, ${(wave * 0.032).toFixed(3)})`;
      cCtx.fillRect(0, y, S, 1.5);
      bCtx.fillStyle = `rgba(255, 255, 255, ${(wave * 0.08).toFixed(3)})`;
      bCtx.fillRect(0, y, S, 1.5);
      rCtx.fillStyle = `rgba(40, 40, 40, ${(wave * 0.14).toFixed(3)})`;
      rCtx.fillRect(0, y, S, 1.5);
    } else {
      cCtx.fillStyle = `rgba(8, 10, 15, ${(-wave * 0.048).toFixed(3)})`;
      cCtx.fillRect(0, y, S, 1.5);
      bCtx.fillStyle = `rgba(20, 20, 20, ${(-wave * 0.08).toFixed(3)})`;
      bCtx.fillRect(0, y, S, 1.5);
    }
  }

  // Outer machined inset chamfer groove
  const drawChamferBorder = (ctx: CanvasRenderingContext2D, stroke: string, lw: number) => {
    createRoundedRectPath(ctx, 26, 26, S - 52, S - 52, 26);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  };
  drawChamferBorder(cCtx, 'rgba(10, 13, 20, 0.72)', 7);
  drawChamferBorder(bCtx, '#303030', 9);
  drawChamferBorder(rCtx, '#A8A8A8', 9);
  drawChamferBorder(mCtx, '#707070', 8);

  // Subtle top-left bevel glint inside border
  createRoundedRectPath(cCtx, 32, 32, S - 64, S - 64, 22);
  cCtx.strokeStyle = 'rgba(244, 245, 247, 0.09)';
  cCtx.lineWidth = 2;
  cCtx.stroke();

  // Four precision corner calibration notches
  const cornerPts: readonly [number, number][] = [
    [64, 64],
    [S - 64, 64],
    [64, S - 64],
    [S - 64, S - 64],
  ];
  for (const [cx, cy] of cornerPts) {
    cCtx.fillStyle = 'rgba(12, 15, 22, 0.75)';
    cCtx.beginPath();
    cCtx.arc(cx, cy, 6.5, 0, Math.PI * 2);
    cCtx.fill();

    cCtx.strokeStyle = 'rgba(230, 178, 60, 0.24)';
    cCtx.lineWidth = 1.6;
    cCtx.stroke();

    bCtx.fillStyle = '#2A2A2A';
    bCtx.beginPath();
    bCtx.arc(cx, cy, 6.5, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Engraved geometric FHE vault cipher emblem in center
  const drawCipherMark = (
    ctx: CanvasRenderingContext2D,
    stroke: string,
    accentStroke: string,
    lw: number,
  ) => {
    ctx.save();
    ctx.translate(C, C);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Outer precision octagon
    const rOct = 94;
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = (i * Math.PI) / 4 + Math.PI / 8;
      const px = Math.cos(a) * rOct;
      const py = Math.sin(a) * rOct;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();

    // Rotated inner diamond lattice
    const rDia = 64;
    ctx.beginPath();
    ctx.moveTo(0, -rDia);
    ctx.lineTo(rDia, 0);
    ctx.lineTo(0, rDia);
    ctx.lineTo(-rDia, 0);
    ctx.closePath();
    ctx.stroke();

    // Cardinal micro crosshairs between octagon and diamond
    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 68, Math.sin(a) * 68);
      ctx.lineTo(Math.cos(a) * 116, Math.sin(a) * 116);
      ctx.stroke();
    }

    // Center vault hex keyhole ring
    ctx.strokeStyle = accentStroke;
    ctx.lineWidth = lw * 0.9;
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (i * Math.PI) / 3 - Math.PI / 6;
      const px = Math.cos(a) * 24;
      const py = Math.sin(a) * 24;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();

    // Center machined dot
    ctx.fillStyle = accentStroke;
    ctx.beginPath();
    ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  };

  drawCipherMark(cCtx, 'rgba(13, 17, 26, 0.72)', 'rgba(230, 178, 60, 0.34)', 4.5);
  // Crisp highlight lip offset +1px to read like precision engraving
  cCtx.save();
  cCtx.translate(1.5, 1.5);
  drawCipherMark(cCtx, 'rgba(244, 245, 247, 0.085)', 'rgba(244, 245, 247, 0.14)', 1.8);
  cCtx.restore();

  drawCipherMark(bCtx, '#242424', '#181818', 6);
  drawCipherMark(rCtx, '#B4B4B4', '#404040', 6);
  drawCipherMark(mCtx, '#7A7A7A', '#F0F0F0', 5);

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

/** Procedural brushed dark-gunmetal plinth texture */
function buildPlinthTextures(maxAnisotropy: number): PlinthTextures {
  const S = 512;
  const [cCan, cCtx] = createCanvas(S, S);
  const [bCan, bCtx] = createCanvas(S, S);
  const [rCan, rCtx] = createCanvas(S, S);

  cCtx.fillStyle = '#181D28';
  cCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#5E5E5E';
  rCtx.fillRect(0, 0, S, S);

  for (let y = 0; y < S; y += 2) {
    const wave = Math.sin(y * 0.29) * 0.5 + Math.cos(y * 0.91 + 1.1) * 0.5;
    if (wave > 0) {
      cCtx.fillStyle = `rgba(220, 230, 245, ${(wave * 0.024).toFixed(3)})`;
      cCtx.fillRect(0, y, S, 1.5);
      bCtx.fillStyle = `rgba(255, 255, 255, ${(wave * 0.06).toFixed(3)})`;
      bCtx.fillRect(0, y, S, 1.5);
    } else {
      cCtx.fillStyle = `rgba(5, 7, 11, ${(-wave * 0.045).toFixed(3)})`;
      cCtx.fillRect(0, y, S, 1.5);
      bCtx.fillStyle = `rgba(0, 0, 0, ${(-wave * 0.06).toFixed(3)})`;
      bCtx.fillRect(0, y, S, 1.5);
    }
  }

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

function buildContactShadowTexture(): THREE.CanvasTexture {
  const S = 256;
  const [canvas, ctx] = createCanvas(S, S);
  const grad = ctx.createRadialGradient(S / 2, S / 2, S * 0.12, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.80)');
  grad.addColorStop(0.58, 'rgba(0, 0, 0, 0.44)');
  grad.addColorStop(0.84, 'rgba(0, 0, 0, 0.12)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function resolveTileMode(
  idx: number,
  phase: MinesPhase,
  mines: ReadonlySet<number>,
  revealed: ReadonlySet<number>,
  detonatedIndex: number | null,
): TileVisualMode {
  if (revealed.has(idx)) return 'revealedGem';
  if (detonatedIndex === idx) return 'detonatedMine';
  const roundEnded = phase === 'cashed' || phase === 'busted';
  if (roundEnded) {
    return mines.has(idx) ? 'hiddenMine' : 'unrevealedGem';
  }
  return 'closed';
}

function FallbackGemIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      <polygon
        points="18,3 31,13 26,32 10,32 5,13"
        fill="#10B981"
        stroke="#A7F3D0"
        strokeOpacity="0.55"
        strokeWidth="1.2"
      />
      <polygon points="18,3 24,13 18,31 12,13" fill="#34D399" fillOpacity="0.82" />
    </svg>
  );
}

function FallbackMineIcon({ detonated, className }: { detonated: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      <g stroke={detonated ? '#F2485B' : '#C8283E'} strokeWidth="2.4" strokeLinecap="round">
        <line x1="18" y1="3.5" x2="18" y2="9" />
        <line x1="18" y1="27" x2="18" y2="32.5" />
        <line x1="3.5" y1="18" x2="9" y2="18" />
        <line x1="27" y1="18" x2="32.5" y2="18" />
        <line x1="7.8" y1="7.8" x2="11.6" y2="11.6" />
        <line x1="24.4" y1="24.4" x2="28.2" y2="28.2" />
        <line x1="28.2" y1="7.8" x2="24.4" y2="11.6" />
        <line x1="11.6" y1="24.4" x2="7.8" y2="28.2" />
      </g>
      <circle
        cx="18"
        cy="18"
        r="9.5"
        fill={detonated ? '#C8283E' : '#8E1E2E'}
        stroke="#F4F5F7"
        strokeOpacity="0.25"
        strokeWidth="1"
      />
    </svg>
  );
}

/** Graceful 2D fallback if WebGL context is unavailable */
function MinesStageFallback({
  phase,
  mines,
  revealed,
  detonatedIndex,
  onTileClick,
}: Omit<ThreeMinesStageProps, 'className'>) {
  return (
    <div className="flex h-full w-full items-center justify-center p-2">
      <div className="grid aspect-square w-[min(100%,440px,calc(100dvh-236px))] max-w-[440px] max-h-full grid-cols-5 grid-rows-5 gap-2.5 rounded-2xl bg-[#181D28] border border-white/[0.1] p-3.5">
        {Array.from({ length: TOTAL_TILES }, (_, idx) => {
          const mode = resolveTileMode(idx, phase, mines, revealed, detonatedIndex);
          const interactive = phase === 'playing' && !revealed.has(idx);
          return (
            <button
              key={idx}
              type="button"
              disabled={!interactive}
              onClick={() => onTileClick(idx)}
              aria-label={`Vault tile ${idx + 1}`}
              className={[
                'flex items-center justify-center rounded-xl border transition-all duration-150 select-none',
                mode === 'revealedGem'
                  ? 'bg-[#122620] border-[#10B981]/60'
                  : mode === 'detonatedMine'
                    ? 'bg-[#2A1318] border-[#C8283E]'
                    : mode === 'hiddenMine'
                      ? 'bg-[#1E1418] border-[#C8283E]/45 opacity-90'
                      : mode === 'unrevealedGem'
                        ? 'bg-[#171C26] border-white/[0.06] opacity-55'
                        : interactive
                          ? 'bg-[#232A39] hover:bg-[#2B3345] border-white/[0.1] hover:border-[#E6B23C]/70 cursor-pointer'
                          : 'bg-[#232A39] border-white/[0.1]',
              ].join(' ')}
            >
              {mode === 'revealedGem' ? (
                <FallbackGemIcon className="h-[58%] w-[58%]" />
              ) : mode === 'detonatedMine' || mode === 'hiddenMine' ? (
                <FallbackMineIcon
                  detonated={mode === 'detonatedMine'}
                  className="h-[58%] w-[58%]"
                />
              ) : mode === 'unrevealedGem' ? (
                <FallbackGemIcon className="h-[42%] w-[42%] opacity-40" />
              ) : (
                <span className="h-2 w-2 rounded-full bg-white/[0.16]" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ThreeMinesStage({
  phase,
  mines,
  revealed,
  detonatedIndex,
  onTileClick,
  className,
}: ThreeMinesStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const onTileClickRef = useRef(onTileClick);
  onTileClickRef.current = onTileClick;

  const stateRef = useRef({
    phase,
    mines,
    revealed,
    detonatedIndex,
    hoveredIndex: null as number | null,
    prevDetonated: detonatedIndex,
    shakeStart: -1,
    detonationFlash: 0,
    lastClearedCount: revealed.size,
  });

  useEffect(() => {
    const s = stateRef.current;
    s.phase = phase;
    s.mines = mines;
    s.revealed = revealed;
    s.detonatedIndex = detonatedIndex;

    if (detonatedIndex !== null && detonatedIndex !== s.prevDetonated) {
      s.shakeStart = performance.now();
      s.detonationFlash = 1.0;
    }
    s.prevDetonated = detonatedIndex;
    s.lastClearedCount = revealed.size;
  }, [phase, mines, revealed, detonatedIndex]);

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
    renderer.toneMappingExposure = 1.14;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const scene = new THREE.Scene();

    // Ergonomic elevated isometric / 3-quarter camera (fov: 32)
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
    const camLookTarget = new THREE.Vector3(0, -0.05, 0.14);

    // PMREM RoomEnvironment reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.06;
    roomEnv.dispose();
    pmrem.dispose();

    // Swiss Luxury Architectural Vault Studio Lighting Stack
    const keyLight = new THREE.DirectionalLight(0xfff4df, 2.4);
    keyLight.position.set(4.8, 9.6, 5.4);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xaec6e8, 0.92);
    fillLight.position.set(-6.0, 5.4, 3.8);
    scene.add(fillLight);

    const goldRimLight = new THREE.PointLight(0xe6b23c, 6.2, 22, 1.4);
    goldRimLight.position.set(0.3, 4.4, -5.8);
    scene.add(goldRimLight);

    const frontSpecularLight = new THREE.PointLight(0xf4f7ff, 2.5, 16, 1.6);
    frontSpecularLight.position.set(-1.1, 4.8, 4.4);
    scene.add(frontSpecularLight);

    const stateAccentLight = new THREE.PointLight(0x10b981, 0.0, 12, 1.8);
    stateAccentLight.position.set(0, 2.8, 0.4);
    scene.add(stateAccentLight);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const capTex = buildVaultCapTextures(maxAnisotropy);
    const plinthTex = buildPlinthTextures(maxAnisotropy);
    const shadowTex = buildContactShadowTexture();

    // Disposables registry for deterministic GPU cleanup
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

    // Shared Swiss Luxury Architectural Vault PBR Material Library
    const plinthGunmetalMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: plinthTex.map,
        bumpMap: plinthTex.bumpMap,
        bumpScale: 0.014,
        roughnessMap: plinthTex.roughnessMap,
        roughness: 0.92,
        metalness: 0.78,
        envMapIntensity: 1.2,
      }),
    );

    const plinthRailMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x202736,
        metalness: 0.84,
        roughness: 0.30,
        clearcoat: 0.25,
        clearcoatRoughness: 0.2,
        envMapIntensity: 1.3,
      }),
    );

    const recessedFloorMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x10141c,
        metalness: 0.62,
        roughness: 0.48,
        envMapIntensity: 0.95,
      }),
    );

    const champagneGoldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        metalness: 0.94,
        roughness: 0.22,
        clearcoat: 0.32,
        clearcoatRoughness: 0.16,
        envMapIntensity: 1.48,
      }),
    );

    const satinBrassMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd49f34,
        metalness: 0.92,
        roughness: 0.28,
        envMapIntensity: 1.35,
      }),
    );

    const tileBodyMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x232a39,
        metalness: 0.84,
        roughness: 0.31,
        clearcoat: 0.26,
        clearcoatRoughness: 0.2,
        envMapIntensity: 1.32,
      }),
    );

    const tileCapFaceMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: capTex.map,
        bumpMap: capTex.bumpMap,
        bumpScale: 0.022,
        roughnessMap: capTex.roughnessMap,
        roughness: 1.0,
        metalnessMap: capTex.metalnessMap,
        metalness: 1.0,
        envMapIntensity: 1.32,
      }),
    );

    // Bezel state materials (shared roles)
    const bezelIdleMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262e3e,
        metalness: 0.82,
        roughness: 0.36,
        envMapIntensity: 1.15,
      }),
    );

    const bezelHoverGoldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        emissive: 0xe6b23c,
        emissiveIntensity: 0.32,
        metalness: 0.95,
        roughness: 0.18,
        clearcoat: 0.4,
        envMapIntensity: 1.55,
      }),
    );

    const bezelEmeraldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x10b981,
        emissive: 0x059669,
        emissiveIntensity: 0.34,
        metalness: 0.84,
        roughness: 0.22,
        clearcoat: 0.35,
        envMapIntensity: 1.45,
      }),
    );

    const bezelDetonatedMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc8283e,
        emissive: 0xc8283e,
        emissiveIntensity: 0.65,
        metalness: 0.78,
        roughness: 0.26,
        envMapIntensity: 1.35,
      }),
    );

    const bezelHiddenMineMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8e1e2e,
        emissive: 0x6b1220,
        emissiveIntensity: 0.3,
        metalness: 0.78,
        roughness: 0.32,
        envMapIntensity: 1.2,
      }),
    );

    const bezelMutedGemMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1f3630,
        metalness: 0.72,
        roughness: 0.42,
        envMapIntensity: 1.0,
      }),
    );

    // Faceted 3D Emerald Crystal materials
    const emeraldCrystalMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x10b981,
        emissive: 0x065f46,
        emissiveIntensity: 0.46,
        metalness: 0.08,
        roughness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        ior: 1.62,
        reflectivity: 1.0,
        specularIntensity: 1.0,
        specularColor: new THREE.Color(0xa7f3d0),
        envMapIntensity: 1.9,
        flatShading: true,
      }),
    );

    const emeraldCoreMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x34d399,
        emissive: 0x10b981,
        emissiveIntensity: 0.85,
        metalness: 0.12,
        roughness: 0.14,
        flatShading: true,
      }),
    );

    const mutedEmeraldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x1d6b56,
        emissive: 0x0a2e25,
        emissiveIntensity: 0.16,
        metalness: 0.18,
        roughness: 0.24,
        clearcoat: 0.55,
        clearcoatRoughness: 0.2,
        envMapIntensity: 1.1,
        flatShading: true,
      }),
    );

    // Spiked Obsidian & Crimson Naval Mine materials
    const mineObsidianMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x181d28,
        metalness: 0.88,
        roughness: 0.26,
        clearcoat: 0.38,
        clearcoatRoughness: 0.18,
        envMapIntensity: 1.4,
        flatShading: true,
      }),
    );

    const mineSpikeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2d3546,
        metalness: 0.9,
        roughness: 0.24,
        envMapIntensity: 1.45,
      }),
    );

    const mineCollarMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x451a23,
        metalness: 0.84,
        roughness: 0.3,
        envMapIntensity: 1.3,
      }),
    );

    const mineRubyDetonatedMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xc8283e,
        emissive: 0xe11d48,
        emissiveIntensity: 1.4,
        metalness: 0.14,
        roughness: 0.14,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.5,
      }),
    );

    const mineRubyPassiveMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xa31f33,
        emissive: 0x9f1239,
        emissiveIntensity: 0.58,
        metalness: 0.18,
        roughness: 0.2,
        clearcoat: 0.6,
        envMapIntensity: 1.25,
      }),
    );

    const hitProxyMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }));

    const boardRoot = new THREE.Group();
    boardRoot.name = 'encryptedMinesVaultBoard';
    scene.add(boardRoot);

    // 1. Sculpted Brushed-Gunmetal Recessed Plinth Housing
    const plinthSlabGeo = trackGeo(new RoundedBoxGeometry(5.96, 0.38, 5.96, 4, 0.085));
    const plinthSlab = new THREE.Mesh(plinthSlabGeo, plinthGunmetalMat);
    plinthSlab.position.y = -0.265;
    plinthSlab.name = 'vaultPlinthSlab';
    boardRoot.add(plinthSlab);

    // Recessed dark obsidian deck inside the plinth
    const innerDeckGeo = trackGeo(new THREE.BoxGeometry(5.36, 0.04, 5.36));
    const innerDeck = new THREE.Mesh(innerDeckGeo, recessedFloorMat);
    innerDeck.position.y = -0.075;
    innerDeck.name = 'vaultRecessedDeck';
    boardRoot.add(innerDeck);

    // Perimeter raised brushed-titanium bevel rails forming the recessed well
    const railLongGeo = trackGeo(new RoundedBoxGeometry(5.92, 0.125, 0.30, 3, 0.032));
    const railSideGeo = trackGeo(new RoundedBoxGeometry(0.30, 0.125, 5.34, 3, 0.032));
    const northRail = new THREE.Mesh(railLongGeo, plinthRailMat);
    northRail.position.set(0, -0.045, -2.81);
    const southRail = new THREE.Mesh(railLongGeo, plinthRailMat);
    southRail.position.set(0, -0.045, 2.81);
    const westRail = new THREE.Mesh(railSideGeo, plinthRailMat);
    westRail.position.set(-2.81, -0.045, 0);
    const eastRail = new THREE.Mesh(railSideGeo, plinthRailMat);
    eastRail.position.set(2.81, -0.045, 0);
    boardRoot.add(northRail, southRail, westRail, eastRail);

    // Precision inlaid champagne-gold hairline frame around the recessed well
    const goldFrameGeo = trackGeo(
      createHollowFrameGeometry(5.38, 5.31, 0.09, 0.06, 0.018, 0.004),
    );
    const goldFrameMesh = new THREE.Mesh(goldFrameGeo, champagneGoldMat);
    goldFrameMesh.position.y = -0.038;
    goldFrameMesh.name = 'vaultGoldPerimeterFrame';
    boardRoot.add(goldFrameMesh);

    // Sculpted Brass Corner Bolts (4 main hex bolts + 8 perimeter micro fasteners)
    const boltWasherGeo = trackGeo(new THREE.CylinderGeometry(0.115, 0.125, 0.022, 20));
    const boltHeadGeo = trackGeo(new THREE.CylinderGeometry(0.078, 0.084, 0.042, 6));
    const boltSocketGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.014, 6));

    const cornerBoltCoords: readonly [number, number][] = [
      [-2.76, -2.76],
      [2.76, -2.76],
      [-2.76, 2.76],
      [2.76, 2.76],
    ];
    const washerInst = new THREE.InstancedMesh(boltWasherGeo, satinBrassMat, 4);
    const headInst = new THREE.InstancedMesh(boltHeadGeo, champagneGoldMat, 4);
    const socketInst = new THREE.InstancedMesh(boltSocketGeo, recessedFloorMat, 4);
    washerInst.name = 'cornerBrassBolts';

    const dummy = new THREE.Object3D();
    cornerBoltCoords.forEach(([bx, bz], i) => {
      dummy.position.set(bx, 0.022, bz);
      dummy.rotation.set(0, Math.PI / 6, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      washerInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(bx, 0.042, bz);
      dummy.updateMatrix();
      headInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(bx, 0.060, bz);
      dummy.updateMatrix();
      socketInst.setMatrixAt(i, dummy.matrix);
    });
    washerInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    socketInst.instanceMatrix.needsUpdate = true;
    boardRoot.add(washerInst, headInst, socketInst);

    const rivetGeo = trackGeo(new THREE.CylinderGeometry(0.034, 0.038, 0.022, 12));
    const rivetCoords: readonly [number, number][] = [
      [-1.04, -2.81],
      [1.04, -2.81],
      [-1.04, 2.81],
      [1.04, 2.81],
      [-2.81, -1.04],
      [-2.81, 1.04],
      [2.81, -1.04],
      [2.81, 1.04],
    ];
    const rivetInst = new THREE.InstancedMesh(rivetGeo, satinBrassMat, rivetCoords.length);
    rivetCoords.forEach(([rx, rz], i) => {
      dummy.position.set(rx, 0.02, rz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      rivetInst.setMatrixAt(i, dummy.matrix);
    });
    rivetInst.instanceMatrix.needsUpdate = true;
    boardRoot.add(rivetInst);

    // 2. Instanced Static Recessed Brass Sockets across all 25 cells
    const socketWellGeo = trackGeo(new RoundedBoxGeometry(0.88, 0.04, 0.88, 2, 0.035));
    const brassRingGeo = trackGeo(new THREE.TorusGeometry(0.245, 0.022, 12, 28));
    brassRingGeo.rotateX(Math.PI / 2);
    const brassPuckGeo = trackGeo(new THREE.CylinderGeometry(0.145, 0.18, 0.026, 20));
    const socketProngGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.055, 0.08));

    const wellInst = new THREE.InstancedMesh(socketWellGeo, recessedFloorMat, TOTAL_TILES);
    const brassRingInst = new THREE.InstancedMesh(brassRingGeo, champagneGoldMat, TOTAL_TILES);
    const brassPuckInst = new THREE.InstancedMesh(brassPuckGeo, satinBrassMat, TOTAL_TILES);
    const socketProngsInst = new THREE.InstancedMesh(socketProngGeo, satinBrassMat, TOTAL_TILES * 4);
    brassRingInst.name = 'recessedBrassSockets';

    let prongIdx = 0;
    for (let i = 0; i < TOTAL_TILES; i += 1) {
      const col = i % GRID_DIM;
      const row = Math.floor(i / GRID_DIM);
      const cx = (col - 2) * CELL_PITCH;
      const cz = (row - 2) * CELL_PITCH;

      dummy.position.set(cx, -0.058, cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      wellInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(cx, -0.036, cz);
      dummy.updateMatrix();
      brassRingInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(cx, -0.044, cz);
      dummy.updateMatrix();
      brassPuckInst.setMatrixAt(i, dummy.matrix);

      for (let p = 0; p < 4; p += 1) {
        const a = (p * Math.PI) / 2 + Math.PI / 4;
        dummy.position.set(cx + Math.cos(a) * 0.255, -0.026, cz + Math.sin(a) * 0.255);
        dummy.rotation.set(0, -a + Math.PI / 2, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        socketProngsInst.setMatrixAt(prongIdx, dummy.matrix);
        prongIdx += 1;
      }
    }
    wellInst.instanceMatrix.needsUpdate = true;
    brassRingInst.instanceMatrix.needsUpdate = true;
    brassPuckInst.instanceMatrix.needsUpdate = true;
    socketProngsInst.instanceMatrix.needsUpdate = true;
    boardRoot.add(wellInst, brassRingInst, brassPuckInst, socketProngsInst);

    // 3. Shared Geometries for 25 Interactive Vault Tiles, Faceted Emerald Crystals, and Naval Mines
    const hitProxyGeo = trackGeo(new THREE.BoxGeometry(0.95, 0.26, 0.95));
    const tileBezelGeo = trackGeo(
      createHollowFrameGeometry(0.905, 0.82, 0.085, 0.055, 0.028, 0.005),
    );
    const tileBodyGeo = trackGeo(
      new RoundedBoxGeometry(TILE_SIZE, TILE_HEIGHT, TILE_SIZE, 4, 0.028),
    );
    const tileCapPlateGeo = trackGeo(new THREE.PlaneGeometry(0.755, 0.755));
    tileCapPlateGeo.rotateX(-Math.PI / 2);

    const capHoverAccentGeo = trackGeo(
      createHollowFrameGeometry(0.835, 0.775, 0.068, 0.048, 0.014, 0.003),
    );

    // Emerald Crystal shared geometry parts
    const gemOuterGeo = trackGeo(new THREE.OctahedronGeometry(0.245, 0));
    const gemCoreGeo = trackGeo(new THREE.OctahedronGeometry(0.118, 0));
    const gemGirdleGeo = trackGeo(new THREE.OctahedronGeometry(0.268, 0));

    // Spiked Naval Mine shared geometry parts
    const mineHullGeo = trackGeo(new THREE.IcosahedronGeometry(0.205, 1));
    const mineCollarGeo = trackGeo(new THREE.TorusGeometry(0.202, 0.024, 8, 18));
    mineCollarGeo.rotateX(Math.PI / 2);
    const mineSpikeGeo = trackGeo(new THREE.ConeGeometry(0.038, 0.145, 8));
    const mineCoreGeo = trackGeo(new THREE.IcosahedronGeometry(0.168, 1));
    const mineBeaconGeo = trackGeo(new THREE.SphereGeometry(0.064, 14, 10));
    const shockRingGeo = trackGeo(new THREE.RingGeometry(0.21, 0.245, 32));

    // Precompute radial naval mine horn unit directions (1 top + 4 upper-diagonal + 5 equatorial)
    const upAxis = new THREE.Vector3(0, 1, 0);
    const mineSpikeDirs: THREE.Vector3[] = [new THREE.Vector3(0, 1, 0)];
    for (let k = 0; k < 4; k += 1) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      mineSpikeDirs.push(new THREE.Vector3(Math.cos(a) * 0.74, 0.67, Math.sin(a) * 0.74).normalize());
    }
    for (let k = 0; k < 5; k += 1) {
      const a = (k * Math.PI * 2) / 5;
      mineSpikeDirs.push(new THREE.Vector3(Math.cos(a) * 0.99, 0.14, Math.sin(a) * 0.99).normalize());
    }

    const tileRigs: TileRig[] = [];
    const hitProxies: THREE.Mesh[] = [];

    for (let i = 0; i < TOTAL_TILES; i += 1) {
      const col = i % GRID_DIM;
      const row = Math.floor(i / GRID_DIM);
      const x = (col - 2) * CELL_PITCH;
      const z = (row - 2) * CELL_PITCH;

      const cellGroup = new THREE.Group();
      cellGroup.position.set(x, 0, z);
      boardRoot.add(cellGroup);

      // Raycast hit proxy (invisible to renderer, 100% solid for raycaster)
      const hitProxy = new THREE.Mesh(hitProxyGeo, hitProxyMat);
      hitProxy.position.y = 0.06;
      hitProxy.userData.tileIndex = i;
      cellGroup.add(hitProxy);
      hitProxies.push(hitProxy);

      // Socket perimeter state bezel
      const bezelMesh = new THREE.Mesh(tileBezelGeo, bezelIdleMat);
      bezelMesh.position.y = -0.025;
      cellGroup.add(bezelMesh);

      // 3D Machined Titanium Vault Cap
      const capGroup = new THREE.Group();
      capGroup.position.y = 0.055;
      cellGroup.add(capGroup);

      const capBody = new THREE.Mesh(tileBodyGeo, tileBodyMat);
      capGroup.add(capBody);

      const capPlate = new THREE.Mesh(tileCapPlateGeo, tileCapFaceMat);
      capPlate.position.y = TILE_HEIGHT / 2 + 0.002;
      capGroup.add(capPlate);

      const capAccentMesh = new THREE.Mesh(capHoverAccentGeo, bezelHoverGoldMat);
      capAccentMesh.position.y = TILE_HEIGHT / 2 - 0.003;
      capAccentMesh.visible = false;
      capGroup.add(capAccentMesh);

      // Faceted 3D Emerald Crystal Assembly
      const gemGroup = new THREE.Group();
      gemGroup.position.y = -0.04;
      gemGroup.visible = false;
      cellGroup.add(gemGroup);

      const gemOuterMesh = new THREE.Mesh(gemOuterGeo, emeraldCrystalMat);
      gemOuterMesh.scale.set(0.84, 1.38, 0.84);
      gemGroup.add(gemOuterMesh);

      const gemCoreMesh = new THREE.Mesh(gemCoreGeo, emeraldCoreMat);
      gemCoreMesh.scale.set(0.82, 1.24, 0.82);
      gemGroup.add(gemCoreMesh);

      const gemGirdleMesh = new THREE.Mesh(gemGirdleGeo, emeraldCrystalMat);
      gemGirdleMesh.scale.set(0.96, 0.22, 0.96);
      gemGroup.add(gemGirdleMesh);

      // 3D Spiked Obsidian & Crimson Naval Mine Assembly
      const mineGroup = new THREE.Group();
      mineGroup.position.y = -0.04;
      mineGroup.visible = false;
      cellGroup.add(mineGroup);

      const mineHull = new THREE.Mesh(mineHullGeo, mineObsidianMat);
      mineGroup.add(mineHull);

      const mineCollar = new THREE.Mesh(mineCollarGeo, mineCollarMat);
      mineGroup.add(mineCollar);

      const mineCoreMesh = new THREE.Mesh(mineCoreGeo, mineRubyPassiveMat);
      mineCoreMesh.scale.set(1.1, 0.55, 1.1);
      mineGroup.add(mineCoreMesh);

      const mineBeaconMesh = new THREE.Mesh(mineBeaconGeo, mineRubyPassiveMat);
      mineBeaconMesh.position.set(0, 0.168, 0);
      mineGroup.add(mineBeaconMesh);

      for (const dir of mineSpikeDirs) {
        const spike = new THREE.Mesh(mineSpikeGeo, mineSpikeMat);
        spike.position.copy(dir).multiplyScalar(0.245);
        spike.quaternion.setFromUnitVectors(upAxis, dir);
        mineGroup.add(spike);
      }

      // Crisp architectural crimson shockwave ring on detonation
      const shockRingMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xc8283e,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      const shockRingMesh = new THREE.Mesh(shockRingGeo, shockRingMat);
      shockRingMesh.rotation.x = -Math.PI / 2;
      shockRingMesh.position.y = 0.015;
      shockRingMesh.visible = false;
      cellGroup.add(shockRingMesh);

      tileRigs.push({
        index: i,
        row,
        col,
        x,
        z,
        hitProxy,
        bezelMesh,
        capGroup,
        capAccentMesh,
        gemGroup,
        gemOuterMesh,
        gemCoreMesh,
        gemGirdleMesh,
        mineGroup,
        mineCoreMesh,
        mineBeaconMesh,
        shockRingMesh,
        shockRingMat,
        hoverProgress: 0,
        openProgress: 0,
        revealAnim: 0,
        shockProgress: 1,
        mode: 'closed',
      });
    }

    // Grounding Contact Shadow beneath Vault Plinth
    const floorShadowGeo = trackGeo(new THREE.PlaneGeometry(8.8, 8.8));
    const floorShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.86,
      }),
    );
    const floorShadow = new THREE.Mesh(floorShadowGeo, floorShadowMat);
    floorShadow.rotation.x = -Math.PI / 2;
    floorShadow.position.y = -0.46;
    scene.add(floorShadow);

    // Responsive camera framing keeping all 25 tiles big, crisp, and zero-clipping
    const baseCamPos = new THREE.Vector3();
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);

      const aspect = w / h;
      camera.aspect = aspect;

      // Elevated 3/4 isometric framing (50 deg elevation) with generous fit margin
      const dist = Math.max(10.8, 13.7 / Math.max(0.75, aspect));
      baseCamPos.set(0, dist * 0.77, dist * 0.64);
      camera.position.copy(baseCamPos);
      camera.lookAt(camLookTarget);
      camera.updateProjectionMatrix();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    // Raycaster for rock-solid tile hover + click
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const pickTileAtClient = (clientX: number, clientY: number): number | null => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(hitProxies, false);
      if (hits.length === 0) return null;
      const idx = hits[0].object.userData.tileIndex;
      return typeof idx === 'number' ? idx : null;
    };

    const isTileInteractive = (idx: number | null): boolean => {
      if (idx === null) return false;
      const s = stateRef.current;
      return s.phase === 'playing' && !s.revealed.has(idx);
    };

    const onPointerMove = (ev: PointerEvent) => {
      const idx = pickTileAtClient(ev.clientX, ev.clientY);
      stateRef.current.hoveredIndex = idx;
      canvas.style.cursor = isTileInteractive(idx) ? 'pointer' : 'default';
    };

    let pointerDownOnCanvas = false;

    const onPointerDown = () => {
      pointerDownOnCanvas = true;
    };

    const onPointerLeave = () => {
      pointerDownOnCanvas = false;
      stateRef.current.hoveredIndex = null;
      canvas.style.cursor = 'default';
    };

    const onClick = (ev: MouseEvent) => {
      if (!pointerDownOnCanvas) return;
      pointerDownOnCanvas = false;
      const idx = pickTileAtClient(ev.clientX, ev.clientY);
      if (idx !== null && isTileInteractive(idx)) {
        onTileClickRef.current(idx);
      }
    };

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglFailed(true);
    };

    canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
    canvas.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('pointerleave', onPointerLeave, { passive: true });
    canvas.addEventListener('click', onClick);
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
      const s = stateRef.current;

      // Keep cursor synced if phase changes while pointer remains stationary over a tile
      canvas.style.cursor = isTileInteractive(s.hoveredIndex) ? 'pointer' : 'default';

      // Pulse detonated ruby mine emissive cleanly
      const rubyPulse = 1.25 + Math.sin(elapsed * 5.8) * 0.45;
      mineRubyDetonatedMat.emissiveIntensity = reducedMotion ? 1.35 : rubyPulse;

      // Update each of the 25 vault tiles
      const hoverSpeed = 1 - Math.exp(-dt * 15);
      const openRate = reducedMotion ? 14 : 4.2;

      for (let i = 0; i < TOTAL_TILES; i += 1) {
        const rig = tileRigs[i];
        const nextMode = resolveTileMode(i, s.phase, s.mines, s.revealed, s.detonatedIndex);

        // Detect mode transitions for crisp entry effects
        if (nextMode !== rig.mode) {
          if (nextMode === 'detonatedMine') {
            rig.shockProgress = 0;
            rig.revealAnim = 0;
          } else if (nextMode !== 'closed' && rig.mode === 'closed') {
            rig.revealAnim = 0;
          } else if (nextMode === 'closed') {
            rig.revealAnim = 0;
            rig.shockProgress = 1;
          }
          rig.mode = nextMode;
        }

        const interactive = s.phase === 'playing' && !s.revealed.has(i);
        const hovered = interactive && s.hoveredIndex === i;
        const targetHover = hovered ? 1 : 0;
        rig.hoverProgress += (targetHover - rig.hoverProgress) * hoverSpeed;

        const shouldOpen = nextMode !== 'closed';
        if (shouldOpen) {
          rig.openProgress = Math.min(1, rig.openProgress + dt * openRate);
          rig.revealAnim = Math.min(1, rig.revealAnim + dt * (reducedMotion ? 12 : 3.2));
        } else {
          rig.openProgress = Math.max(0, rig.openProgress - dt * (reducedMotion ? 14 : 5.4));
          rig.revealAnim = 0;
        }

        // Smooth cubic easing for shutter slide/flip reveal
        const openEase = 1 - Math.pow(1 - rig.openProgress, 3);

        // Vault cap animation: hover lifts +0.08 Y; opening flips/slides cleanly into vault recess without occluding rear rows
        if (rig.openProgress < 0.98) {
          rig.capGroup.visible = true;
          const hoverY = rig.hoverProgress * HOVER_LIFT_Y * (1 - openEase);
          const openDropY = -0.17 * openEase;
          rig.capGroup.position.set(0, 0.055 + hoverY + openDropY, -0.12 * openEase);
          rig.capGroup.rotation.x = -0.46 * openEase;
          const capScale = openEase > 0.55 ? Math.max(0.01, 1 - (openEase - 0.55) / 0.45) : 1;
          rig.capGroup.scale.set(capScale, capScale, capScale);
          rig.capAccentMesh.visible = rig.hoverProgress > 0.04 && !shouldOpen;
        } else {
          rig.capGroup.visible = false;
        }

        // Socket perimeter bezel material role & hover elevation
        if (nextMode === 'revealedGem') {
          rig.bezelMesh.material = bezelEmeraldMat;
          rig.bezelMesh.position.y = -0.02;
        } else if (nextMode === 'detonatedMine') {
          rig.bezelMesh.material = bezelDetonatedMat;
          rig.bezelMesh.position.y = -0.018;
        } else if (nextMode === 'hiddenMine') {
          rig.bezelMesh.material = bezelHiddenMineMat;
          rig.bezelMesh.position.y = -0.022;
        } else if (nextMode === 'unrevealedGem') {
          rig.bezelMesh.material = bezelMutedGemMat;
          rig.bezelMesh.position.y = -0.025;
        } else if (hovered) {
          rig.bezelMesh.material = bezelHoverGoldMat;
          rig.bezelMesh.position.y = -0.014 + rig.hoverProgress * 0.018;
        } else {
          rig.bezelMesh.material = bezelIdleMat;
          rig.bezelMesh.position.y = -0.025;
        }

        // Faceted 3D Emerald Crystal animation (safe reveal or round-end muted safe preview)
        if (nextMode === 'revealedGem' || nextMode === 'unrevealedGem') {
          const isMuted = nextMode === 'unrevealedGem';
          rig.gemGroup.visible = rig.openProgress > 0.14;
          rig.mineGroup.visible = false;

          rig.gemOuterMesh.material = isMuted ? mutedEmeraldMat : emeraldCrystalMat;
          rig.gemGirdleMesh.material = isMuted ? mutedEmeraldMat : emeraldCrystalMat;
          rig.gemCoreMesh.visible = !isMuted;

          // Spring pop-out curve
          const popT = Math.min(1, rig.revealAnim * 1.15);
          const overshoot =
            popT < 1
              ? 1 - Math.pow(1 - popT, 3) + Math.sin(popT * Math.PI) * 0.14 * (1 - popT)
              : 1;
          const targetScale = isMuted ? 0.56 : 1.0;
          const sc = Math.max(0.01, overshoot * targetScale);
          rig.gemGroup.scale.set(sc, sc, sc);

          const bob =
            reducedMotion || isMuted
              ? 0
              : Math.sin(elapsed * 2.5 + i * 0.72) * 0.026;
          const baseGemY = isMuted ? 0.14 : 0.27;
          rig.gemGroup.position.y = -0.04 + (baseGemY + 0.04) * Math.min(1, overshoot) + bob;

          if (!reducedMotion) {
            rig.gemGroup.rotation.y += dt * (isMuted ? 0.35 : 1.25);
          } else {
            rig.gemGroup.rotation.y = Math.PI / 4;
          }
        } else if (nextMode === 'detonatedMine' || nextMode === 'hiddenMine') {
          // Spiked Obsidian & Crimson Naval Mine animation
          const isDet = nextMode === 'detonatedMine';
          rig.mineGroup.visible = rig.openProgress > 0.12;
          rig.gemGroup.visible = false;

          rig.mineCoreMesh.material = isDet ? mineRubyDetonatedMat : mineRubyPassiveMat;
          rig.mineBeaconMesh.material = isDet ? mineRubyDetonatedMat : mineRubyPassiveMat;

          const popT = Math.min(1, rig.revealAnim * 1.35);
          const popEase = 1 - Math.pow(1 - popT, 3);
          const targetScale = isDet ? 1.08 : 0.86;
          const sc = Math.max(0.01, popEase * targetScale);
          rig.mineGroup.scale.set(sc, sc, sc);
          rig.mineGroup.position.y = -0.05 + 0.25 * popEase;

          if (!reducedMotion) {
            rig.mineGroup.rotation.y += dt * (isDet ? 0.9 : 0.28);
          }
        } else {
          rig.gemGroup.visible = false;
          rig.mineGroup.visible = false;
        }

        // Brief architectural crimson shockwave ring on detonated tile
        if (rig.shockProgress < 1 && !reducedMotion) {
          rig.shockProgress = Math.min(1, rig.shockProgress + dt * 2.35);
          rig.shockRingMesh.visible = true;
          const easeOut = 1 - Math.pow(1 - rig.shockProgress, 2.5);
          const ringScale = 0.65 + easeOut * 1.9;
          rig.shockRingMesh.scale.set(ringScale, ringScale, 1);
          rig.shockRingMat.opacity = (1 - rig.shockProgress) * 0.72;
        } else {
          rig.shockRingMesh.visible = false;
        }
      }

      // Subtle gold rim modulation when vault is armed vs idle
      const targetRim = s.phase === 'playing' ? 7.0 : s.phase === 'cashed' ? 7.4 : 5.6;
      goldRimLight.intensity += (targetRim - goldRimLight.intensity) * (1 - Math.exp(-dt * 5));

      // Dynamic ambient state accent light (gentle emerald when gems revealed, brief crimson pulse on detonation)
      if (s.detonationFlash > 0.01) {
        s.detonationFlash = Math.max(0, s.detonationFlash - dt * 1.8);
      }
      if (s.phase === 'busted') {
        stateAccentLight.color.setHex(0xc8283e);
        const targetI = 1.6 + s.detonationFlash * 3.8;
        stateAccentLight.intensity += (targetI - stateAccentLight.intensity) * (1 - Math.exp(-dt * 8));
      } else if (s.revealed.size > 0 || s.phase === 'cashed') {
        stateAccentLight.color.setHex(0x10b981);
        const targetI = Math.min(3.4, 0.9 + s.revealed.size * 0.28);
        stateAccentLight.intensity += (targetI - stateAccentLight.intensity) * (1 - Math.exp(-dt * 5));
      } else {
        stateAccentLight.intensity += (0 - stateAccentLight.intensity) * (1 - Math.exp(-dt * 5));
      }

      // Crisp brief camera micro-shake on mine detonation
      let shakeX = 0;
      let shakeY = 0;
      if (!reducedMotion && s.shakeStart > 0) {
        const shakeElapsed = (now - s.shakeStart) / 1000;
        const shakeDuration = 0.36;
        if (shakeElapsed < shakeDuration) {
          const decay = Math.pow(1 - shakeElapsed / shakeDuration, 2.2);
          shakeX = Math.sin(shakeElapsed * 56) * 0.095 * decay;
          shakeY = Math.cos(shakeElapsed * 44) * 0.065 * decay;
        } else {
          s.shakeStart = -1;
        }
      }

      camera.position.set(baseCamPos.x + shakeX, baseCamPos.y + shakeY, baseCamPos.z);
      camera.lookAt(camLookTarget);

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();

      capTex.map.dispose();
      capTex.bumpMap.dispose();
      capTex.roughnessMap.dispose();
      capTex.metalnessMap.dispose();
      plinthTex.map.dispose();
      plinthTex.bumpMap.dispose();
      plinthTex.roughnessMap.dispose();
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
        <MinesStageFallback
          phase={phase}
          mines={mines}
          revealed={revealed}
          detonatedIndex={detonatedIndex}
          onTileClick={onTileClick}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      role="region"
      aria-label="Interactive 3D Encrypted Mines 5x5 Vault Board"
      className={['relative select-none overflow-hidden', className ?? ''].join(' ')}
    />
  );
}

export default ThreeMinesStage;
