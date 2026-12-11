import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export interface ThreeKenoStageProps {
  /** Player's currently selected numbers (1..25) */
  picks: readonly number[];
  /** Numbers sequentially revealed in the current/latest draw (up to 5) */
  revealedDraws: readonly number[];
  /** Whether the 5-ball draw sequence is currently in progress */
  drawing: boolean;
  /** Maximum selectable tiles (default 5) */
  maxPicks?: number;
  /** Called when an interactive tile (1..25) is clicked */
  onToggleTile: (num: number) => void;
  /** Optional wrapper className */
  className?: string;
}

const GRID_DIM = 5;
const TOTAL_TILES = GRID_DIM * GRID_DIM;
const DRAW_SLOTS = 5;
const CELL_PITCH = 0.96;
const TILE_SIZE = 0.8;
const TILE_HEIGHT = 0.145;
const GRID_CENTER_Z = 0.62;
const RAIL_Z = -2.72;
const RAIL_BASE_Y = 0.24;
const BALL_RADIUS = 0.305;
const BALL_REST_Y = RAIL_BASE_Y + 0.04 + BALL_RADIUS;
const BALL_PITCH = 0.96;
const BALL_ENTRY_X = 2.68;

type KenoTileState = 'idle' | 'picked' | 'hit' | 'miss';

interface KenoAtlasTextures {
  maps: Record<KenoTileState, THREE.CanvasTexture>;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface PlinthTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface KenoTileRig {
  num: number;
  idx: number;
  hitProxy: THREE.Mesh;
  bezelMesh: THREE.Mesh;
  tileGroup: THREE.Group;
  bodyMesh: THREE.Mesh;
  capMesh: THREE.Mesh;
  capHoverRing: THREE.Mesh;
  flashRingMesh: THREE.Mesh;
  flashRingMat: THREE.MeshBasicMaterial;
  hoverProgress: number;
  currentY: number;
  flipAnim: number;
  flashAnim: number;
  state: KenoTileState;
}

interface DrawSphereRig {
  slot: number;
  slotX: number;
  cradleRingMesh: THREE.Mesh;
  sphereMesh: THREE.Mesh;
  sphereCtx: CanvasRenderingContext2D;
  sphereTex: THREE.CanvasTexture;
  paintedNum: number | null;
  paintedMatched: boolean;
  rollAnim: number;
  active: boolean;
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return [canvas, ctx];
}

function drawRoundedRectPath(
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
  bevel = 0.005,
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

/**
 * Build high-DPI 2048x2048 5x5 numbered vault tile cap atlases (409px per numeral)
 * for all 4 Keno tile states plus shared engraved bump & roughness maps.
 */
function buildKenoCapAtlases(maxAnisotropy: number): KenoAtlasTextures {
  const ATLAS = 2048;
  const CELL = ATLAS / GRID_DIM;

  const states: readonly KenoTileState[] = ['idle', 'picked', 'hit', 'miss'];
  const stateCanvases = {} as Record<KenoTileState, [HTMLCanvasElement, CanvasRenderingContext2D]>;
  for (const st of states) {
    stateCanvases[st] = createCanvas(ATLAS, ATLAS);
  }
  const [bCan, bCtx] = createCanvas(ATLAS, ATLAS);
  const [rCan, rCtx] = createCanvas(ATLAS, ATLAS);

  bCtx.fillStyle = '#8A8A8A';
  bCtx.fillRect(0, 0, ATLAS, ATLAS);
  rCtx.fillStyle = '#585858';
  rCtx.fillRect(0, 0, ATLAS, ATLAS);

  const paintCell = (
    ctx: CanvasRenderingContext2D,
    st: KenoTileState,
    num: number,
    ox: number,
    oy: number,
  ) => {
    const cx = ox + CELL / 2;
    const cy = oy + CELL / 2;

    // Base brushed metallic tile surface
    const grad = ctx.createLinearGradient(ox, oy, ox + CELL, oy + CELL);
    if (st === 'idle') {
      grad.addColorStop(0, '#2B3345');
      grad.addColorStop(0.5, '#232A39');
      grad.addColorStop(1, '#1A202D');
    } else if (st === 'picked') {
      grad.addColorStop(0, '#313B52');
      grad.addColorStop(0.5, '#262E41');
      grad.addColorStop(1, '#1B2231');
    } else if (st === 'hit') {
      grad.addColorStop(0, '#164032');
      grad.addColorStop(0.5, '#102D23');
      grad.addColorStop(1, '#0B1E18');
    } else {
      grad.addColorStop(0, '#191E29');
      grad.addColorStop(0.5, '#141822');
      grad.addColorStop(1, '#0F131B');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(ox, oy, CELL, CELL);

    // Subtle horizontal machined grain inside each tile cell
    for (let y = 0; y < CELL; y += 3) {
      const wave = Math.sin(y * 0.42 + num) * 0.55 + Math.cos(y * 1.15) * 0.45;
      if (wave > 0) {
        ctx.fillStyle = `rgba(244, 245, 247, ${(wave * 0.025).toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(6, 8, 12, ${(-wave * 0.04).toFixed(3)})`;
      }
      ctx.fillRect(ox, oy + y, CELL, 2);
    }

    // Precision inset chamfer frame
    const pad = 26;
    drawRoundedRectPath(ctx, ox + pad, oy + pad, CELL - pad * 2, CELL - pad * 2, 26);
    if (st === 'idle') {
      ctx.strokeStyle = 'rgba(244, 245, 247, 0.11)';
      ctx.lineWidth = 4;
      ctx.stroke();
    } else if (st === 'picked') {
      ctx.strokeStyle = 'rgba(230, 178, 60, 0.85)';
      ctx.lineWidth = 6.5;
      ctx.stroke();

      // Inner champagne hairline
      drawRoundedRectPath(ctx, ox + pad + 12, oy + pad + 12, CELL - (pad + 12) * 2, CELL - (pad + 12) * 2, 18);
      ctx.strokeStyle = 'rgba(230, 178, 60, 0.25)';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (st === 'hit') {
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.95)';
      ctx.lineWidth = 7.5;
      ctx.stroke();

      // Inner champagne-gold emerald accent hairline
      drawRoundedRectPath(ctx, ox + pad + 13, oy + pad + 13, CELL - (pad + 13) * 2, CELL - (pad + 13) * 2, 18);
      ctx.strokeStyle = 'rgba(230, 178, 60, 0.65)';
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      // Drawn miss: crisp brushed silver-steel perimeter + drawn circular stamp reticle
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, 124, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }

    // Top-right precision state pip on picked & hit tiles
    if (st === 'picked' || st === 'hit') {
      const pipX = ox + CELL - 58;
      const pipY = oy + 58;
      ctx.save();
      ctx.translate(pipX, pipY);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = st === 'hit' ? '#34D399' : '#E6B23C';
      ctx.fillRect(-10, -10, 20, 20);
      ctx.restore();
    } else if (st === 'miss') {
      // Subtle silver tick mark top-right confirming drawn status
      const pipX = ox + CELL - 58;
      const pipY = oy + 58;
      ctx.beginPath();
      ctx.arc(pipX, pipY, 8, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(156, 169, 190, 0.68)';
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }

    // Razor-sharp numeral typography
    ctx.save();
    ctx.font = '700 168px "Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Subtle engraved drop depth
    ctx.fillStyle = 'rgba(6, 8, 12, 0.58)';
    ctx.fillText(String(num), cx, cy + 7);

    if (st === 'idle') {
      ctx.fillStyle = '#D8DEE9';
    } else if (st === 'picked') {
      ctx.fillStyle = '#F2C65A';
    } else if (st === 'hit') {
      ctx.fillStyle = '#ECFDF5';
    } else {
      ctx.fillStyle = '#9AA7BD';
    }
    ctx.fillText(String(num), cx, cy + 2);
    ctx.restore();
  };

  for (let i = 0; i < TOTAL_TILES; i += 1) {
    const col = i % GRID_DIM;
    const row = Math.floor(i / GRID_DIM);
    const num = i + 1;
    const ox = col * CELL;
    const oy = row * CELL;
    const cx = ox + CELL / 2;
    const cy = oy + CELL / 2;

    for (const st of states) {
      paintCell(stateCanvases[st][1], st, num, ox, oy);
    }

    // Shared bump & roughness maps (engraved chamfer border + crisp raised numerals)
    drawRoundedRectPath(bCtx, ox + 26, oy + 26, CELL - 52, CELL - 52, 26);
    bCtx.strokeStyle = '#363636';
    bCtx.lineWidth = 8;
    bCtx.stroke();

    bCtx.font = '700 168px "Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, sans-serif';
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillStyle = '#DCDCDC';
    bCtx.fillText(String(num), cx, cy + 2);

    drawRoundedRectPath(rCtx, ox + 26, oy + 26, CELL - 52, CELL - 52, 26);
    rCtx.strokeStyle = '#2A2A2A';
    rCtx.lineWidth = 8;
    rCtx.stroke();

    rCtx.font = '700 168px "Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, sans-serif';
    rCtx.textAlign = 'center';
    rCtx.textBaseline = 'middle';
    rCtx.fillStyle = '#343434';
    rCtx.fillText(String(num), cx, cy + 2);
  }

  const maps = {} as Record<KenoTileState, THREE.CanvasTexture>;
  for (const st of states) {
    const tex = new THREE.CanvasTexture(stateCanvases[st][0]);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAnisotropy;
    maps[st] = tex;
  }

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.anisotropy = maxAnisotropy;

  return { maps, bumpMap, roughnessMap };
}

/** Paint a rich solid-colored lacquered Keno billiard sphere (solid gold or solid emerald on hit) with crisp high-contrast numeral */
function paintKenoSphereCanvas(
  ctx: CanvasRenderingContext2D,
  num: number,
  matched: boolean,
): void {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const scale = H / 256;

  // Solid, deeply saturated lacquered casino ball body (stays rich under ACESFilmic lighting)
  ctx.fillStyle = matched ? '#09734E' : '#B87E14';
  ctx.fillRect(0, 0, W, H);

  // Subtle solid equatorial collar accent band for authentic billiard/keno contour
  const bandH = 12 * scale;
  ctx.fillStyle = matched ? '#064D34' : '#7D5308';
  ctx.fillRect(0, H * 0.5 - bandH * 0.5, W, bandH);

  // Paint upright numbered medallion on front hemisphere (u = 0.25 -> +Z) and back hemisphere (u = 0.75 -> -Z)
  const medallionCenters = [W * 0.25, W * 0.75];
  for (const mx of medallionCenters) {
    const my = H * 0.5;
    const medR = 64 * scale;

    // Bold solid dark bezel ring separating ball color from number disc
    ctx.beginPath();
    ctx.arc(mx, my, medR + 7 * scale, 0, Math.PI * 2);
    ctx.fillStyle = matched ? '#053B28' : '#261A04';
    ctx.fill();

    // High-contrast crisp matte-white number disc (toned slightly below pure white to avoid bloom blowout)
    ctx.beginPath();
    ctx.arc(mx, my, medR, 0, Math.PI * 2);
    ctx.fillStyle = '#ECEAE2';
    ctx.fill();

    // Heavy jet-black numeral (chunky + stroke-reinforced for instant readability at any distance)
    ctx.save();
    const isDouble = num >= 10;
    const fontSize = (isDouble ? 72 : 80) * scale;
    ctx.font = `700 ${fontSize}px "Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.6 * scale;
    ctx.strokeStyle = '#06080C';
    ctx.fillStyle = '#06080C';
    ctx.strokeText(String(num), mx, my + 2 * scale);
    ctx.fillText(String(num), mx, my + 2 * scale);
    ctx.restore();
  }
}

function buildPlinthTextures(maxAnisotropy: number): PlinthTextures {
  const S = 512;
  const [cCan, cCtx] = createCanvas(S, S);
  const [bCan, bCtx] = createCanvas(S, S);
  const [rCan, rCtx] = createCanvas(S, S);

  cCtx.fillStyle = '#181D28';
  cCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#5C5C5C';
  rCtx.fillRect(0, 0, S, S);

  for (let y = 0; y < S; y += 2) {
    const wave = Math.sin(y * 0.31) * 0.5 + Math.cos(y * 0.87 + 0.9) * 0.5;
    if (wave > 0) {
      cCtx.fillStyle = `rgba(220, 232, 248, ${(wave * 0.025).toFixed(3)})`;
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
  grad.addColorStop(0.6, 'rgba(0, 0, 0, 0.42)');
  grad.addColorStop(0.85, 'rgba(0, 0, 0, 0.10)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Graceful 2D fallback when WebGL is unavailable */
function KenoStageFallback({
  picks,
  revealedDraws,
  drawing,
  maxPicks = 5,
  onToggleTile,
}: Omit<ThreeKenoStageProps, 'className'>) {
  const pickSet = new Set(picks);
  const drawnSet = new Set(revealedDraws);

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-2">
      {/* 2D Draw Sphere Rail Fallback */}
      <div className="flex items-center gap-2.5 rounded-xl border border-[#E6B23C]/35 bg-[#181D28] px-4 py-2">
        {Array.from({ length: DRAW_SLOTS }, (_, slot) => {
          const num = revealedDraws[slot];
          const matched = num !== undefined && pickSet.has(num);
          return (
            <div
              key={slot}
              className={[
                'flex h-9 w-9 items-center justify-center rounded-full border font-mono-num text-[13px] font-bold',
                num === undefined
                  ? 'border-white/[0.1] bg-[#0E1117] text-[#6F7685]'
                  : matched
                    ? 'border-[#10B981] bg-[#F4F1EA] text-[#0B3B2B]'
                    : 'border-[#E6B23C] bg-[#F4F1EA] text-[#12161E]',
              ].join(' ')}
            >
              {num ?? '·'}
            </div>
          );
        })}
      </div>

      {/* 2D 5x5 Numbered Matrix Fallback */}
      <div className="grid aspect-square w-[min(100%,410px,calc(100dvh-310px))] max-w-[410px] grid-cols-5 grid-rows-5 gap-2 rounded-2xl border border-white/[0.1] bg-[#181D28] p-3">
        {Array.from({ length: TOTAL_TILES }, (_, i) => {
          const num = i + 1;
          const isPicked = pickSet.has(num);
          const isDrawn = drawnSet.has(num);
          const isHit = isPicked && isDrawn;
          return (
            <button
              key={num}
              type="button"
              disabled={drawing || (!isPicked && picks.length >= maxPicks)}
              onClick={() => onToggleTile(num)}
              aria-label={`Keno tile ${num}`}
              className={[
                'flex items-center justify-center rounded-xl border font-mono-num text-[17px] font-bold transition-colors select-none',
                isHit
                  ? 'border-[#10B981] bg-[#112A22] text-[#34D399]'
                  : isDrawn
                    ? 'border-[#7B879E]/60 bg-[#141822] text-[#9AA7BD]'
                    : isPicked
                      ? 'border-[#E6B23C] bg-[#293142] text-[#E6B23C] cursor-pointer'
                      : 'border-white/[0.1] bg-[#232A39] hover:border-[#E6B23C]/60 text-[#D8DEE9] cursor-pointer disabled:cursor-not-allowed disabled:opacity-55',
              ].join(' ')}
            >
              {num}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ThreeKenoStage({
  picks,
  revealedDraws,
  drawing,
  maxPicks = 5,
  onToggleTile,
  className,
}: ThreeKenoStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const onToggleTileRef = useRef(onToggleTile);
  onToggleTileRef.current = onToggleTile;

  const stateRef = useRef({
    picks: new Set<number>(picks),
    pickCount: picks.length,
    revealedDraws: [...revealedDraws],
    drawnSet: new Set<number>(revealedDraws),
    drawing,
    maxPicks,
    hoveredNum: null as number | null,
  });

  useEffect(() => {
    const s = stateRef.current;
    s.picks = new Set<number>(picks);
    s.pickCount = picks.length;
    s.revealedDraws = [...revealedDraws];
    s.drawnSet = new Set<number>(revealedDraws);
    s.drawing = drawing;
    s.maxPicks = maxPicks;
  }, [picks, revealedDraws, drawing, maxPicks]);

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
    canvas.style.touchAction = 'manipulation';
    container.appendChild(canvas);

    const scene = new THREE.Scene();

    // Ergonomic elevated 3-quarter view framing both the top 3D Brass Sphere Rail and 5x5 Vault Grid
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
    const camLookTarget = new THREE.Vector3(0, 0.04, 0.06);

    // PMREM RoomEnvironment studio reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.06;
    roomEnv.dispose();
    pmrem.dispose();

    // Swiss Luxury Architectural Vault Studio Lighting Stack
    const keyLight = new THREE.DirectionalLight(0xfff4df, 2.38);
    keyLight.position.set(4.8, 9.8, 5.6);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xb2c9ea, 0.94);
    fillLight.position.set(-6.0, 5.4, 4.0);
    scene.add(fillLight);

    const brassRailSpot = new THREE.PointLight(0xffe6b3, 5.2, 18, 1.5);
    brassRailSpot.position.set(0.4, 3.6, -2.0);
    scene.add(brassRailSpot);

    const goldRimLight = new THREE.PointLight(0xe6b23c, 5.6, 22, 1.4);
    goldRimLight.position.set(-0.4, 4.4, -6.2);
    scene.add(goldRimLight);

    const hitAccentLight = new THREE.PointLight(0x10b981, 0.0, 14, 1.7);
    hitAccentLight.position.set(0, 2.9, 0.5);
    scene.add(hitAccentLight);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const capAtlases = buildKenoCapAtlases(maxAnisotropy);
    const plinthTex = buildPlinthTextures(maxAnisotropy);
    const shadowTex = buildContactShadowTexture();

    // Disposables tracker for deterministic full GPU cleanup
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const sphereTextures: THREE.CanvasTexture[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    // Shared Swiss Luxury Architectural Vault Materials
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
        roughness: 0.3,
        clearcoat: 0.25,
        clearcoatRoughness: 0.2,
        envMapIntensity: 1.3,
      }),
    );

    const recessedFloorMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0f131b,
        metalness: 0.62,
        roughness: 0.48,
        envMapIntensity: 0.95,
      }),
    );

    const champagneGoldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        metalness: 0.95,
        roughness: 0.2,
        clearcoat: 0.36,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.5,
      }),
    );

    const satinBrassMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd49f34,
        metalness: 0.92,
        roughness: 0.26,
        envMapIntensity: 1.38,
      }),
    );

    // Tile body materials by state
    const tileBodyMats: Record<KenoTileState, THREE.MeshPhysicalMaterial> = {
      idle: trackMat(
        new THREE.MeshPhysicalMaterial({
          color: 0x232a39,
          metalness: 0.84,
          roughness: 0.31,
          clearcoat: 0.24,
          clearcoatRoughness: 0.2,
          envMapIntensity: 1.3,
        }),
      ),
      picked: trackMat(
        new THREE.MeshPhysicalMaterial({
          color: 0x2a3347,
          metalness: 0.86,
          roughness: 0.26,
          clearcoat: 0.36,
          clearcoatRoughness: 0.16,
          envMapIntensity: 1.42,
        }),
      ),
      hit: trackMat(
        new THREE.MeshPhysicalMaterial({
          color: 0x123228,
          emissive: 0x064e3b,
          emissiveIntensity: 0.35,
          metalness: 0.78,
          roughness: 0.2,
          clearcoat: 0.6,
          clearcoatRoughness: 0.1,
          envMapIntensity: 1.65,
        }),
      ),
      miss: trackMat(
        new THREE.MeshPhysicalMaterial({
          color: 0x151923,
          metalness: 0.72,
          roughness: 0.44,
          clearcoat: 0.12,
          envMapIntensity: 1.0,
        }),
      ),
    };

    // Shared numbered cap materials (swapped per tile with zero allocations)
    const capStateMats: Record<KenoTileState, THREE.MeshStandardMaterial> = {
      idle: trackMat(
        new THREE.MeshStandardMaterial({
          map: capAtlases.maps.idle,
          bumpMap: capAtlases.bumpMap,
          bumpScale: 0.018,
          roughnessMap: capAtlases.roughnessMap,
          roughness: 0.88,
          metalness: 0.52,
          envMapIntensity: 1.18,
        }),
      ),
      picked: trackMat(
        new THREE.MeshStandardMaterial({
          map: capAtlases.maps.picked,
          bumpMap: capAtlases.bumpMap,
          bumpScale: 0.02,
          roughnessMap: capAtlases.roughnessMap,
          roughness: 0.82,
          metalness: 0.58,
          envMapIntensity: 1.32,
        }),
      ),
      hit: trackMat(
        new THREE.MeshStandardMaterial({
          map: capAtlases.maps.hit,
          bumpMap: capAtlases.bumpMap,
          bumpScale: 0.022,
          roughnessMap: capAtlases.roughnessMap,
          roughness: 0.74,
          metalness: 0.56,
          emissive: 0x065f46,
          emissiveIntensity: 0.32,
          envMapIntensity: 1.48,
        }),
      ),
      miss: trackMat(
        new THREE.MeshStandardMaterial({
          map: capAtlases.maps.miss,
          bumpMap: capAtlases.bumpMap,
          bumpScale: 0.014,
          roughnessMap: capAtlases.roughnessMap,
          roughness: 0.94,
          metalness: 0.48,
          envMapIntensity: 0.96,
        }),
      ),
    };

    // Perimeter bezel materials by state
    const bezelIdleMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x252d3d,
        metalness: 0.82,
        roughness: 0.36,
        envMapIntensity: 1.12,
      }),
    );

    const bezelHoverGoldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        emissive: 0xe6b23c,
        emissiveIntensity: 0.3,
        metalness: 0.95,
        roughness: 0.18,
        clearcoat: 0.4,
        envMapIntensity: 1.55,
      }),
    );

    const bezelPickedGoldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        emissive: 0xb4821a,
        emissiveIntensity: 0.24,
        metalness: 0.95,
        roughness: 0.19,
        clearcoat: 0.38,
        envMapIntensity: 1.52,
      }),
    );

    const bezelHitEmeraldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x10b981,
        emissive: 0x10b981,
        emissiveIntensity: 0.52,
        metalness: 0.86,
        roughness: 0.16,
        clearcoat: 0.65,
        envMapIntensity: 1.72,
      }),
    );

    const bezelMissSteelMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7b879e,
        metalness: 0.86,
        roughness: 0.28,
        envMapIntensity: 1.32,
      }),
    );

    const hitProxyMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }));

    const consoleRoot = new THREE.Group();
    consoleRoot.name = 'kenoVaultConsole';
    scene.add(consoleRoot);

    // =========================================================================
    // 1. Sculpted 5x5 Numbered Vault Slab Housing
    // =========================================================================
    const slabGroup = new THREE.Group();
    slabGroup.position.set(0, 0, GRID_CENTER_Z);
    slabGroup.name = 'kenoGridPlinth';
    consoleRoot.add(slabGroup);

    const plinthSlabGeo = trackGeo(new RoundedBoxGeometry(5.38, 0.36, 5.38, 4, 0.08));
    const plinthSlab = new THREE.Mesh(plinthSlabGeo, plinthGunmetalMat);
    plinthSlab.position.y = -0.255;
    slabGroup.add(plinthSlab);

    const innerDeckGeo = trackGeo(new THREE.BoxGeometry(4.86, 0.04, 4.86));
    const innerDeck = new THREE.Mesh(innerDeckGeo, recessedFloorMat);
    innerDeck.position.y = -0.075;
    slabGroup.add(innerDeck);

    // Recessed perimeter raised rails
    const railLongGeo = trackGeo(new RoundedBoxGeometry(5.34, 0.12, 0.26, 3, 0.028));
    const railSideGeo = trackGeo(new RoundedBoxGeometry(0.26, 0.12, 4.86, 3, 0.028));
    const northRail = new THREE.Mesh(railLongGeo, plinthRailMat);
    northRail.position.set(0, -0.045, -2.55);
    const southRail = new THREE.Mesh(railLongGeo, plinthRailMat);
    southRail.position.set(0, -0.045, 2.55);
    const westRail = new THREE.Mesh(railSideGeo, plinthRailMat);
    westRail.position.set(-2.55, -0.045, 0);
    const eastRail = new THREE.Mesh(railSideGeo, plinthRailMat);
    eastRail.position.set(2.55, -0.045, 0);
    slabGroup.add(northRail, southRail, westRail, eastRail);

    // Precision champagne-gold hairline frame around the 5x5 well
    const wellGoldFrameGeo = trackGeo(
      createHollowFrameGeometry(4.92, 4.85, 0.085, 0.055, 0.018, 0.004),
    );
    const wellGoldFrame = new THREE.Mesh(wellGoldFrameGeo, champagneGoldMat);
    wellGoldFrame.position.y = -0.036;
    slabGroup.add(wellGoldFrame);

    // 4 Machined Corner Brass Bolts on the 5x5 Slab
    const boltWasherGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.105, 0.02, 18));
    const boltHeadGeo = trackGeo(new THREE.CylinderGeometry(0.064, 0.068, 0.038, 6));
    const boltWashers = new THREE.InstancedMesh(boltWasherGeo, satinBrassMat, 4);
    const boltHeads = new THREE.InstancedMesh(boltHeadGeo, champagneGoldMat, 4);
    const dummy = new THREE.Object3D();
    const cornerOffsets: readonly [number, number][] = [
      [-2.52, -2.52],
      [2.52, -2.52],
      [-2.52, 2.52],
      [2.52, 2.52],
    ];
    cornerOffsets.forEach(([bx, bz], i) => {
      dummy.position.set(bx, 0.018, bz);
      dummy.rotation.set(0, Math.PI / 6, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      boltWashers.setMatrixAt(i, dummy.matrix);

      dummy.position.set(bx, 0.036, bz);
      dummy.updateMatrix();
      boltHeads.setMatrixAt(i, dummy.matrix);
    });
    boltWashers.instanceMatrix.needsUpdate = true;
    boltHeads.instanceMatrix.needsUpdate = true;
    slabGroup.add(boltWashers, boltHeads);

    // =========================================================================
    // 2. Top 3D Brass Draw Sphere Rail (with 5 Glossy Ivory-and-Gold Spheres)
    // =========================================================================
    const railGroup = new THREE.Group();
    railGroup.position.set(0, RAIL_BASE_Y, RAIL_Z);
    railGroup.name = 'brassDrawSphereRail';
    consoleRoot.add(railGroup);

    // Twin architectural bridge stanchions linking the 5x5 slab seamlessly to the elevated rail
    const stanchionGeo = trackGeo(new RoundedBoxGeometry(0.32, 0.34, 0.92, 3, 0.03));
    const leftStanchion = new THREE.Mesh(stanchionGeo, plinthRailMat);
    leftStanchion.position.set(-2.32, -0.18, 0.56);
    const rightStanchion = new THREE.Mesh(stanchionGeo, plinthRailMat);
    rightStanchion.position.set(2.32, -0.18, 0.56);
    railGroup.add(leftStanchion, rightStanchion);

    // Brass bridge trim pins on stanchions
    const pinGeo = trackGeo(new THREE.CylinderGeometry(0.045, 0.045, 0.38, 14));
    pinGeo.rotateZ(Math.PI / 2);
    const leftPin = new THREE.Mesh(pinGeo, champagneGoldMat);
    leftPin.position.set(-2.32, -0.05, 0.42);
    const rightPin = new THREE.Mesh(pinGeo, champagneGoldMat);
    rightPin.position.set(2.32, -0.05, 0.42);
    railGroup.add(leftPin, rightPin);

    // Sculpted brushed-gunmetal rail trough housing
    const railHousingGeo = trackGeo(new RoundedBoxGeometry(5.28, 0.34, 0.98, 4, 0.055));
    const railHousing = new THREE.Mesh(railHousingGeo, plinthGunmetalMat);
    railHousing.position.y = -0.15;
    railGroup.add(railHousing);

    // Recessed brushed-brass channel bed
    const railBedGeo = trackGeo(new THREE.BoxGeometry(4.92, 0.045, 0.72));
    const railBed = new THREE.Mesh(railBedGeo, recessedFloorMat);
    railBed.position.y = 0.025;
    railGroup.add(railBed);

    // Gleaming brushed-brass front & back guide bars + vertical support posts
    const guideBarGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 5.08, 20));
    guideBarGeo.rotateZ(Math.PI / 2);
    const backGuideBar = new THREE.Mesh(guideBarGeo, champagneGoldMat);
    backGuideBar.position.set(0, 0.25, -0.4);
    const frontGuideBar = new THREE.Mesh(guideBarGeo, champagneGoldMat);
    frontGuideBar.position.set(0, 0.115, 0.4);
    const midRearAccentBarGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 5.08, 16));
    midRearAccentBarGeo.rotateZ(Math.PI / 2);
    const midRearAccentBar = new THREE.Mesh(midRearAccentBarGeo, satinBrassMat);
    midRearAccentBar.position.set(0, 0.105, -0.4);
    railGroup.add(backGuideBar, frontGuideBar, midRearAccentBar);

    // Sculpted brass end-caps: left closed vault stop + right circular feed chute collar
    const leftCapGeo = trackGeo(new RoundedBoxGeometry(0.18, 0.44, 1.02, 3, 0.035));
    const leftCap = new THREE.Mesh(leftCapGeo, satinBrassMat);
    leftCap.position.set(-2.58, 0.04, 0);
    railGroup.add(leftCap);

    const chuteOuterGeo = trackGeo(new THREE.CylinderGeometry(0.39, 0.42, 0.36, 28));
    chuteOuterGeo.rotateZ(Math.PI / 2);
    const chuteOuter = new THREE.Mesh(chuteOuterGeo, champagneGoldMat);
    chuteOuter.position.set(2.66, 0.34, 0);
    const chuteMouthGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.38, 24));
    chuteMouthGeo.rotateZ(Math.PI / 2);
    const chuteMouth = new THREE.Mesh(chuteMouthGeo, recessedFloorMat);
    chuteMouth.position.set(2.65, 0.34, 0);
    const chuteBaseGeo = trackGeo(new RoundedBoxGeometry(0.28, 0.38, 0.96, 3, 0.03));
    const chuteBase = new THREE.Mesh(chuteBaseGeo, plinthRailMat);
    chuteBase.position.set(2.64, 0.01, 0);
    railGroup.add(chuteOuter, chuteMouth, chuteBase);

    // Front brass rail hairline lip
    const railFrontTrimGeo = trackGeo(new THREE.BoxGeometry(5.06, 0.025, 0.032));
    const railFrontTrim = new THREE.Mesh(railFrontTrimGeo, champagneGoldMat);
    railFrontTrim.position.set(0, 0.02, 0.475);
    railGroup.add(railFrontTrim);

    // 5 Recessed Brass Ball Cradles + 5 Glossy Ivory-and-Gold Keno Spheres
    const cradleWellGeo = trackGeo(new THREE.CylinderGeometry(0.23, 0.19, 0.035, 24));
    const cradleRingGeo = trackGeo(new THREE.TorusGeometry(0.265, 0.028, 12, 32));
    cradleRingGeo.rotateX(Math.PI / 2);
    const sphereGeo = trackGeo(new THREE.SphereGeometry(BALL_RADIUS, 36, 28));

    const sphereRigs: DrawSphereRig[] = [];

    for (let slot = 0; slot < DRAW_SLOTS; slot += 1) {
      const slotX = (slot - 2) * BALL_PITCH;

      const cradleWell = new THREE.Mesh(cradleWellGeo, recessedFloorMat);
      cradleWell.position.set(slotX, 0.042, 0);
      railGroup.add(cradleWell);

      const cradleRingMesh = new THREE.Mesh(cradleRingGeo, champagneGoldMat);
      cradleRingMesh.position.set(slotX, 0.058, 0);
      railGroup.add(cradleRingMesh);

      const [sCan, sCtx] = createCanvas(1024, 512);
      paintKenoSphereCanvas(sCtx, slot + 1, false);
      const sphereTex = new THREE.CanvasTexture(sCan);
      sphereTex.colorSpace = THREE.SRGBColorSpace;
      sphereTex.anisotropy = maxAnisotropy;
      sphereTextures.push(sphereTex);

      const sphereMat = trackMat(
        new THREE.MeshPhysicalMaterial({
          map: sphereTex,
          roughness: 0.34,
          metalness: 0.02,
          clearcoat: 0.38,
          clearcoatRoughness: 0.18,
          envMapIntensity: 0.45,
        }),
      );

      const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
      sphereMesh.name = `kenoDrawSphere_${slot + 1}`;
      sphereMesh.rotation.order = 'ZXY';
      sphereMesh.position.set(slotX, BALL_REST_Y - RAIL_BASE_Y, 0);
      sphereMesh.visible = false;
      railGroup.add(sphereMesh);

      sphereRigs.push({
        slot,
        slotX,
        cradleRingMesh,
        sphereMesh,
        sphereCtx: sCtx,
        sphereTex,
        paintedNum: null,
        paintedMatched: false,
        rollAnim: 1,
        active: false,
      });
    }

    // =========================================================================
    // 3. 25 Interactive Beveled Machined Titanium Numbered Tiles (1..25)
    // =========================================================================
    const hitProxyGeo = trackGeo(new THREE.BoxGeometry(CELL_PITCH, 0.36, CELL_PITCH));
    const tileBezelGeo = trackGeo(
      createHollowFrameGeometry(0.86, 0.785, 0.08, 0.052, 0.026, 0.005),
    );
    const tileBodyGeo = trackGeo(
      new RoundedBoxGeometry(TILE_SIZE, TILE_HEIGHT, TILE_SIZE, 4, 0.028),
    );
    const capHoverRingGeo = trackGeo(
      createHollowFrameGeometry(0.805, 0.75, 0.064, 0.045, 0.014, 0.003),
    );
    const flashRingGeo = trackGeo(new THREE.RingGeometry(0.26, 0.31, 32));

    const tileRigs: KenoTileRig[] = [];
    const hitProxies: THREE.Mesh[] = [];

    for (let i = 0; i < TOTAL_TILES; i += 1) {
      const num = i + 1;
      const col = i % GRID_DIM;
      const row = Math.floor(i / GRID_DIM);
      const x = (col - 2) * CELL_PITCH;
      const z = (row - 2) * CELL_PITCH;

      const cellGroup = new THREE.Group();
      cellGroup.position.set(x, 0, z);
      slabGroup.add(cellGroup);

      // Raycast hit proxy (zero render cost, instant rock-solid click targeting)
      const hitProxy = new THREE.Mesh(hitProxyGeo, hitProxyMat);
      hitProxy.position.y = 0.08;
      hitProxy.userData.kenoNum = num;
      cellGroup.add(hitProxy);
      hitProxies.push(hitProxy);

      // Socket perimeter bezel
      const bezelMesh = new THREE.Mesh(tileBezelGeo, bezelIdleMat);
      bezelMesh.position.y = -0.024;
      cellGroup.add(bezelMesh);

      // Animated tile assembly
      const tileGroup = new THREE.Group();
      tileGroup.position.y = 0.055;
      cellGroup.add(tileGroup);

      const bodyMesh = new THREE.Mesh(tileBodyGeo, tileBodyMats.idle);
      tileGroup.add(bodyMesh);

      // High-DPI numbered top cap plate with UVs mapped cleanly to cell (col, row) in the 5x5 atlas
      const capGeo = trackGeo(new THREE.PlaneGeometry(0.72, 0.72));
      capGeo.rotateX(-Math.PI / 2);
      const uv = capGeo.attributes.uv;
      const uvPad = 0.012;
      const u0 = (col + uvPad) / GRID_DIM;
      const u1 = (col + 1 - uvPad) / GRID_DIM;
      const vTop = 1 - (row + uvPad) / GRID_DIM;
      const vBottom = 1 - (row + 1 - uvPad) / GRID_DIM;
      // PlaneGeometry vertices after rotateX(-PI/2): 0=NW, 1=NE, 2=SW, 3=SE
      uv.setXY(0, u0, vTop);
      uv.setXY(1, u1, vTop);
      uv.setXY(2, u0, vBottom);
      uv.setXY(3, u1, vBottom);
      uv.needsUpdate = true;

      const capMesh = new THREE.Mesh(capGeo, capStateMats.idle);
      capMesh.position.y = TILE_HEIGHT / 2 + 0.002;
      tileGroup.add(capMesh);

      // Gleaming top chamfer ring for picked / hovered / hit states
      const capHoverRing = new THREE.Mesh(capHoverRingGeo, bezelPickedGoldMat);
      capHoverRing.position.y = TILE_HEIGHT / 2 - 0.003;
      capHoverRing.visible = false;
      tileGroup.add(capHoverRing);

      // Specular emerald-gold flash ring triggered on Drawn & Hit reveal
      const flashRingMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x34d399,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      const flashRingMesh = new THREE.Mesh(flashRingGeo, flashRingMat);
      flashRingMesh.rotation.x = -Math.PI / 2;
      flashRingMesh.position.y = 0.025;
      flashRingMesh.visible = false;
      cellGroup.add(flashRingMesh);

      tileRigs.push({
        num,
        idx: i,
        hitProxy,
        bezelMesh,
        tileGroup,
        bodyMesh,
        capMesh,
        capHoverRing,
        flashRingMesh,
        flashRingMat,
        hoverProgress: 0,
        currentY: 0.055,
        flipAnim: 1,
        flashAnim: 1,
        state: 'idle',
      });
    }

    // Grounding Contact Shadow beneath Console
    const floorShadowGeo = trackGeo(new THREE.PlaneGeometry(9.4, 10.6));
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
    floorShadow.position.set(0, -0.45, -0.15);
    scene.add(floorShadow);

    // Responsive 3/4 framing fitting both the top Brass Draw Sphere Rail and the full 5x5 Vault Grid
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);

      const aspect = w / h;
      camera.aspect = aspect;

      const vFovRad = THREE.MathUtils.degToRad(camera.fov);
      const tanHalfV = Math.tan(vFovRad / 2);
      const fitWidthDist = 2.95 / (tanHalfV * Math.max(0.72, aspect));
      const isCompact = w < 640 || aspect < 1.35;
      const dist = isCompact
        ? Math.max(10.45, fitWidthDist)
        : Math.max(11.4, 13.6 / Math.max(0.75, aspect));

      camLookTarget.set(0, 0.02, isCompact ? -0.02 : 0.06);
      camera.position.set(0, dist * (isCompact ? 0.77 : 0.75), dist * (isCompact ? 0.635 : 0.665));
      camera.lookAt(camLookTarget);
      camera.updateProjectionMatrix();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    // Raycaster hover + unified mouse/touch tap interaction
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const pickKenoNumAtClient = (clientX: number, clientY: number): number | null => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(hitProxies, false);
      if (hits.length === 0) return null;
      const num = hits[0].object.userData.kenoNum;
      return typeof num === 'number' ? num : null;
    };

    const isNumInteractive = (num: number | null): boolean => {
      if (num === null) return false;
      return !stateRef.current.drawing;
    };

    let activeTap: { pointerId: number; x: number; y: number; num: number | null } | null = null;

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      const num = pickKenoNumAtClient(ev.clientX, ev.clientY);
      activeTap = { pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY, num };
      if (num !== null && isNumInteractive(num)) {
        stateRef.current.hoveredNum = num;
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerType !== 'mouse') return;
      const num = pickKenoNumAtClient(ev.clientX, ev.clientY);
      stateRef.current.hoveredNum = num;
      canvas.style.cursor = isNumInteractive(num) ? 'pointer' : 'default';
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (!activeTap || activeTap.pointerId !== ev.pointerId) return;
      const start = activeTap;
      activeTap = null;
      const moved = Math.hypot(ev.clientX - start.x, ev.clientY - start.y);
      if (ev.pointerType !== 'mouse') {
        stateRef.current.hoveredNum = null;
      }
      if (moved > 18) return;
      const upNum = pickKenoNumAtClient(ev.clientX, ev.clientY);
      const targetNum = upNum ?? start.num;
      if (targetNum !== null && isNumInteractive(targetNum)) {
        onToggleTileRef.current(targetNum);
      }
    };

    const onPointerCancel = () => {
      activeTap = null;
      stateRef.current.hoveredNum = null;
    };

    const onPointerLeave = () => {
      stateRef.current.hoveredNum = null;
      canvas.style.cursor = 'default';
    };

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglFailed(true);
    };

    canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
    canvas.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('pointerup', onPointerUp, { passive: true });
    canvas.addEventListener('pointercancel', onPointerCancel, { passive: true });
    canvas.addEventListener('pointerleave', onPointerLeave, { passive: true });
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

      canvas.style.cursor = isNumInteractive(s.hoveredNum) ? 'pointer' : 'default';

      // Subtle emerald hit bezel pulse
      bezelHitEmeraldMat.emissiveIntensity = reducedMotion
        ? 0.5
        : 0.46 + Math.sin(elapsed * 4.2) * 0.14;

      let hitCount = 0;

      // 1. Animate 25 Numbered Vault Tiles
      const damp = 1 - Math.exp(-dt * 14);
      for (let i = 0; i < TOTAL_TILES; i += 1) {
        const rig = tileRigs[i];
        const isPicked = s.picks.has(rig.num);
        const isDrawn = s.drawnSet.has(rig.num);
        const nextState: KenoTileState =
          isPicked && isDrawn
            ? 'hit'
            : isDrawn
              ? 'miss'
              : isPicked
                ? 'picked'
                : 'idle';

        if (nextState === 'hit') hitCount += 1;

        if (nextState !== rig.state) {
          if (nextState === 'hit') {
            rig.flipAnim = 0;
            rig.flashAnim = 0;
          }
          rig.state = nextState;
          rig.bodyMesh.material = tileBodyMats[nextState];
          rig.capMesh.material = capStateMats[nextState];
        }

        const interactive = !s.drawing;
        const hovered = interactive && s.hoveredNum === rig.num;
        rig.hoverProgress += ((hovered ? 1 : 0) - rig.hoverProgress) * damp;

        // Elevation target per state + smooth hover lift
        const baseY =
          nextState === 'hit'
            ? 0.185
            : nextState === 'picked'
              ? 0.125
              : nextState === 'miss'
                ? 0.006
                : 0.055;
        const hoverBoost = hovered ? (nextState === 'picked' ? 0.045 : 0.075) : 0;
        const targetY = baseY + hoverBoost * rig.hoverProgress;
        rig.currentY += (targetY - rig.currentY) * damp;

        // Celebratory 3D axial flip + pop on Drawn & Hit
        let flipPopY = 0;
        let flipRotX = 0;
        if (rig.flipAnim < 1) {
          rig.flipAnim = Math.min(1, rig.flipAnim + dt * (reducedMotion ? 10 : 2.5));
          if (!reducedMotion) {
            const ease = 1 - Math.pow(1 - rig.flipAnim, 3);
            flipRotX = -ease * Math.PI * 2;
            flipPopY = Math.sin(rig.flipAnim * Math.PI) * 0.24;
          }
        }

        rig.tileGroup.position.y = rig.currentY + flipPopY;
        rig.tileGroup.rotation.x = flipRotX;

        // Bezel & top chamfer ring visual roles
        if (nextState === 'hit') {
          rig.bezelMesh.material = bezelHitEmeraldMat;
          rig.bezelMesh.position.y = -0.016;
          rig.capHoverRing.material = bezelHitEmeraldMat;
          rig.capHoverRing.visible = true;
        } else if (nextState === 'picked') {
          rig.bezelMesh.material = hovered ? bezelHoverGoldMat : bezelPickedGoldMat;
          rig.bezelMesh.position.y = -0.018 + rig.hoverProgress * 0.014;
          rig.capHoverRing.material = bezelPickedGoldMat;
          rig.capHoverRing.visible = true;
        } else if (nextState === 'miss') {
          rig.bezelMesh.material = bezelMissSteelMat;
          rig.bezelMesh.position.y = -0.025;
          rig.capHoverRing.visible = false;
        } else if (hovered) {
          rig.bezelMesh.material = bezelHoverGoldMat;
          rig.bezelMesh.position.y = -0.016 + rig.hoverProgress * 0.014;
          rig.capHoverRing.material = bezelHoverGoldMat;
          rig.capHoverRing.visible = true;
        } else {
          rig.bezelMesh.material = bezelIdleMat;
          rig.bezelMesh.position.y = -0.024;
          rig.capHoverRing.visible = false;
        }

        // Expanding specular emerald-gold flash ring when a Drawn & Hit tile lands
        if (rig.flashAnim < 1 && !reducedMotion) {
          rig.flashAnim = Math.min(1, rig.flashAnim + dt * 2.2);
          rig.flashRingMesh.visible = true;
          const easeOut = 1 - Math.pow(1 - rig.flashAnim, 2.4);
          const sc = 0.72 + easeOut * 1.45;
          rig.flashRingMesh.scale.set(sc, sc, 1);
          rig.flashRingMat.opacity = (1 - rig.flashAnim) * 0.85;
        } else {
          rig.flashRingMesh.visible = false;
        }
      }

      // 2. Animate 5 Glossy 3D Numbered Ivory-and-Gold Keno Spheres on Top Brass Rail
      const settledTiltX = -0.58; // Tilts front +Z medallion directly up toward the elevated camera
      const restLocalY = BALL_REST_Y - RAIL_BASE_Y;

      for (let slot = 0; slot < DRAW_SLOTS; slot += 1) {
        const rig = sphereRigs[slot];
        const drawnNum = s.revealedDraws[slot];

        if (drawnNum === undefined) {
          rig.active = false;
          rig.sphereMesh.visible = false;
          rig.cradleRingMesh.material = champagneGoldMat;
          rig.paintedNum = null;
          continue;
        }

        const matched = s.picks.has(drawnNum);

        // Repaint sphere canvas texture only if number or hit status changed
        if (rig.paintedNum !== drawnNum || rig.paintedMatched !== matched) {
          paintKenoSphereCanvas(rig.sphereCtx, drawnNum, matched);
          rig.sphereTex.needsUpdate = true;
          if (!rig.active || rig.paintedNum !== drawnNum) {
            rig.rollAnim = 0;
          }
          rig.paintedNum = drawnNum;
          rig.paintedMatched = matched;
        }

        rig.active = true;
        rig.sphereMesh.visible = true;
        rig.cradleRingMesh.material = matched ? bezelHitEmeraldMat : champagneGoldMat;

        if (rig.rollAnim < 1) {
          rig.rollAnim = Math.min(1, rig.rollAnim + dt * (reducedMotion ? 8 : 2.35));
        }

        const t = rig.rollAnim;
        const easeX = 1 - Math.pow(1 - t, 3.2);
        const curX = BALL_ENTRY_X + (rig.slotX - BALL_ENTRY_X) * easeX;

        // Smooth chute emergence arc + cushioned settle hop inside brass cradle
        let hopY = 0;
        let emergeScale = 1;
        if (!reducedMotion && t < 1) {
          const dropArc = Math.max(0, 1 - t / 0.34);
          const chuteDrop = dropArc * dropArc * 0.14;
          const settleBounce =
            t > 0.56
              ? Math.abs(Math.sin(((t - 0.56) / 0.44) * Math.PI * 1.5)) * (1 - t) * 0.12
              : 0;
          hopY = chuteDrop + settleBounce;
          if (t < 0.14) {
            emergeScale = 0.68 + (t / 0.14) * 0.32;
          }
        }

        rig.sphereMesh.position.set(curX, restLocalY + hopY, 0);
        rig.sphereMesh.scale.set(emergeScale, emergeScale, emergeScale);

        // Physically coupled leftward Z-roll finishing cleanly upright (rotZ = 0, rotX = -0.58)
        const travelDist = BALL_ENTRY_X - rig.slotX;
        const exactTurns = Math.max(1, Math.round(travelDist / (Math.PI * 2 * BALL_RADIUS)));
        const rollZ = reducedMotion ? 0 : -(1 - easeX) * exactTurns * Math.PI * 2;
        rig.sphereMesh.rotation.set(settledTiltX, 0, rollZ);
      }

      // Dynamic studio accent light modulation on hits & active draw
      const targetHitIntensity = hitCount > 0 ? Math.min(3.8, 1.1 + hitCount * 0.65) : 0;
      hitAccentLight.intensity += (targetHitIntensity - hitAccentLight.intensity) * (1 - Math.exp(-dt * 5));

      const targetRailSpot = s.drawing ? 6.6 : 5.2;
      brassRailSpot.intensity += (targetRailSpot - brassRailSpot.intensity) * (1 - Math.exp(-dt * 6));

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
      for (const tex of sphereTextures) tex.dispose();

      capAtlases.maps.idle.dispose();
      capAtlases.maps.picked.dispose();
      capAtlases.maps.hit.dispose();
      capAtlases.maps.miss.dispose();
      capAtlases.bumpMap.dispose();
      capAtlases.roughnessMap.dispose();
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
        <KenoStageFallback
          picks={picks}
          revealedDraws={revealedDraws}
          drawing={drawing}
          maxPicks={maxPicks}
          onToggleTile={onToggleTile}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      role="region"
      aria-label="Interactive 3D Keno 5x5 Numbered Vault Grid and Brass Draw Sphere Rail"
      className={['relative select-none touch-manipulation overflow-hidden', className ?? ''].join(' ')}
    />
  );
}

export default ThreeKenoStage;
