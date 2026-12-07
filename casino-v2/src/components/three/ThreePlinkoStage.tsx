import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export interface PlinkoDropSpec {
  id: string;
  steps: readonly number[];
  bucket: number;
  multiplier: number;
}

export interface ThreePlinkoStageProps {
  /** Number of peg rows (8 in PlinkoGame -> 52 pegs, 9 buckets) */
  rows: number;
  /** Exact multiplier table matching the current risk level (length = rows + 1) */
  multipliers: readonly number[];
  /** Currently active balls in flight; new IDs spawn automatically */
  activeDrops: readonly PlinkoDropSpec[];
  /** Fired the frame a sphere strikes a peg at (row, col) */
  onPegHit?: (ballId: string, row: number, col: number, segment: number) => void;
  /** Fired the frame a sphere enters its deterministic landing bucket */
  onBallLanded?: (ballId: string, bucket: number) => void;
  /** Optional wrapper className */
  className?: string;
}

const COL_STEP = 0.62;
const ROW_STEP = 0.54;
const Y_TOP = 2.06;
const Y_CHUTE = Y_TOP + 0.66;
const PEG_RADIUS = 0.056;
const PEG_LENGTH = 0.23;
const BALL_RADIUS = 0.132;
const BALL_Z = 0.148;
const BALL_SPEED = 5.4; // segments per second (~1.67s cascade)
const MAX_ACTIVE_BALLS = 24;
const TRAIL_PER_BALL = 5;
const MAX_PEG_FLASHES = 28;
const SINK_DURATION = 0.17;

interface SlateTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface WoodTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface BucketFaceSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  bodyMesh: THREE.Mesh;
  faceMat: THREE.MeshStandardMaterial;
  goldMat: THREE.Material;
  titaniumMat: THREE.Material;
}

interface SimBall {
  id: string;
  steps: readonly number[];
  bucket: number;
  multiplier: number;
  progress: number;
  lastRowHit: number;
  landed: boolean;
  sinkTime: number;
  poolIndex: number;
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotZ: number;
  trail: Array<{ x: number; y: number; z: number }>;
  trailAccum: number;
}

interface PegFlashState {
  active: boolean;
  pegIndex: number;
  x: number;
  y: number;
  life: number;
}

interface BucketSpringState {
  offsetY: number;
  velY: number;
  flash: number;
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

function formatMultiplier(mult: number): string {
  return mult >= 10 ? `${mult}x` : `${mult.toFixed(1)}x`;
}

function getBucketTier(mult: number): 'gold' | 'bronze' | 'emerald' | 'slate' {
  if (mult >= 5) return 'gold';
  if (mult >= 2) return 'bronze';
  if (mult >= 1) return 'emerald';
  return 'slate';
}

/** Procedural honed obsidian-slate backboard with architectural milled row lines and subtle FHE crest */
function buildSlateBackboardTextures(rows: number, maxAnisotropy: number): SlateTextureSet {
  const W = 1024;
  const H = 1024;
  const [cCan, cCtx] = createCanvas(W, H);
  const [bCan, bCtx] = createCanvas(W, H);
  const [rCan, rCtx] = createCanvas(W, H);

  // Subtle architectural obsidian-slate vertical radial gradient
  const bg = cCtx.createRadialGradient(W * 0.5, H * 0.38, 40, W * 0.5, H * 0.5, W * 0.68);
  bg.addColorStop(0, '#1C2230');
  bg.addColorStop(0.55, '#141822');
  bg.addColorStop(1, '#0E1118');
  cCtx.fillStyle = bg;
  cCtx.fillRect(0, 0, W, H);

  bCtx.fillStyle = '#7C7C7C';
  bCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#B8B8B8'; // Honed matte slate (~0.72 roughness)
  rCtx.fillRect(0, 0, W, H);

  // Fine mineral slate micro-grain
  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 6500; i += 1) {
    const x = rand() * W;
    const y = rand() * H;
    const w = 1 + rand() * 3.5;
    const h = 1 + rand() * 1.8;
    const bright = rand() > 0.5;
    cCtx.fillStyle = bright ? 'rgba(255, 255, 255, 0.018)' : 'rgba(0, 0, 0, 0.045)';
    cCtx.fillRect(x, y, w, h);
    bCtx.fillStyle = bright ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.06)';
    bCtx.fillRect(x, y, w, h);
  }

  // Faint machined triangular pyramid guideline inlay
  cCtx.save();
  cCtx.strokeStyle = 'rgba(230, 178, 60, 0.075)';
  cCtx.lineWidth = 2;
  cCtx.beginPath();
  cCtx.moveTo(W * 0.5, H * 0.1);
  cCtx.lineTo(W * 0.92, H * 0.84);
  cCtx.lineTo(W * 0.08, H * 0.84);
  cCtx.closePath();
  cCtx.stroke();
  cCtx.restore();

  // Horizontal calibration hairlines for each peg row
  for (let r = 0; r < rows; r += 1) {
    const yFrac = 0.145 + (r / Math.max(1, rows - 1)) * 0.65;
    const y = yFrac * H;
    cCtx.strokeStyle = 'rgba(255, 255, 255, 0.028)';
    cCtx.lineWidth = 1.4;
    cCtx.beginPath();
    cCtx.moveTo(W * 0.06, y);
    cCtx.lineTo(W * 0.94, y);
    cCtx.stroke();

    bCtx.strokeStyle = '#5C5C5C';
    bCtx.lineWidth = 2;
    bCtx.beginPath();
    bCtx.moveTo(W * 0.06, y);
    bCtx.lineTo(W * 0.94, y);
    bCtx.stroke();
  }

  // Subtle central cryptographic hexagon watermark
  cCtx.save();
  cCtx.translate(W * 0.5, H * 0.45);
  cCtx.strokeStyle = 'rgba(230, 178, 60, 0.055)';
  cCtx.lineWidth = 2.5;
  for (const rad of [140, 118]) {
    cCtx.beginPath();
    for (let k = 0; k < 6; k += 1) {
      const a = (k * Math.PI) / 3 - Math.PI / 6;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (k === 0) cCtx.moveTo(px, py);
      else cCtx.lineTo(px, py);
    }
    cCtx.closePath();
    cCtx.stroke();
  }
  cCtx.restore();

  // Inner brass perimeter hairline border
  const pad = 28;
  cCtx.strokeStyle = 'rgba(230, 178, 60, 0.24)';
  cCtx.lineWidth = 3;
  drawRoundedRect(cCtx, pad, pad, W - pad * 2, H - pad * 2, 16);
  cCtx.stroke();

  rCtx.strokeStyle = '#484848';
  rCtx.lineWidth = 4;
  drawRoundedRect(rCtx, pad, pad, W - pad * 2, H - pad * 2, 16);
  rCtx.stroke();

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

/** Procedural turned walnut / dark mahogany wood grain for the vertical side rails and plinth */
function buildWalnutWoodTextures(maxAnisotropy: number): WoodTextureSet {
  const W = 512;
  const H = 512;
  const [cCan, cCtx] = createCanvas(W, H);
  const [bCan, bCtx] = createCanvas(W, H);
  const [rCan, rCtx] = createCanvas(W, H);

  const grad = cCtx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#18100C');
  grad.addColorStop(0.28, '#2B1B15');
  grad.addColorStop(0.55, '#241914');
  grad.addColorStop(0.82, '#311F18');
  grad.addColorStop(1, '#150E0B');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, W, H);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#404040';
  rCtx.fillRect(0, 0, W, H);

  for (let x = 0; x < W; x += 2) {
    const wave =
      Math.sin(x * 0.09) * 0.5 +
      Math.sin(x * 0.24 + 1.2) * 0.32 +
      Math.cos(x * 0.48) * 0.18;
    const warm = Math.max(0, wave) * 0.18;
    const dark = Math.max(0, -wave) * 0.26;
    if (warm > 0.01) {
      cCtx.fillStyle = `rgba(122, 68, 42, ${warm.toFixed(3)})`;
      cCtx.fillRect(x, 0, 2, H);
      bCtx.fillStyle = `rgba(255, 255, 255, ${(warm * 0.28).toFixed(3)})`;
      bCtx.fillRect(x, 0, 2, H);
      rCtx.fillStyle = `rgba(92, 92, 92, ${(warm * 0.35).toFixed(3)})`;
      rCtx.fillRect(x, 0, 2, H);
    } else if (dark > 0.01) {
      cCtx.fillStyle = `rgba(8, 5, 4, ${dark.toFixed(3)})`;
      cCtx.fillRect(x, 0, 2, H);
      bCtx.fillStyle = `rgba(0, 0, 0, ${(dark * 0.25).toFixed(3)})`;
      bCtx.fillRect(x, 0, 2, H);
    }
  }

  for (let i = 0; i < 24; i += 1) {
    const x0 = (i / 24) * W;
    cCtx.beginPath();
    for (let y = 0; y <= H; y += 16) {
      const xx = x0 + Math.sin((y / H) * Math.PI * 4 + i * 0.8) * 5;
      if (y === 0) cCtx.moveTo(xx, y);
      else cCtx.lineTo(xx, y);
    }
    cCtx.strokeStyle = i % 2 === 0 ? 'rgba(136, 74, 44, 0.10)' : 'rgba(10, 6, 5, 0.2)';
    cCtx.lineWidth = 2.2;
    cCtx.stroke();
  }

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 2);
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(1, 2);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1, 2);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

/** Paint a crisp high-DPI metallic multiplier nameplate onto a bucket's reusable CanvasTexture */
function paintBucketFaceplate(ctx: CanvasRenderingContext2D, mult: number) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const tier = getBucketTier(mult);

  ctx.clearRect(0, 0, W, H);

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  if (tier === 'gold') {
    grad.addColorStop(0, '#D9A12B');
    grad.addColorStop(0.48, '#BD8416');
    grad.addColorStop(1, '#8A5C0A');
  } else if (tier === 'bronze') {
    grad.addColorStop(0, '#2A3142');
    grad.addColorStop(0.55, '#1D2230');
    grad.addColorStop(1, '#141822');
  } else if (tier === 'emerald') {
    grad.addColorStop(0, '#222938');
    grad.addColorStop(0.55, '#181E2B');
    grad.addColorStop(1, '#121620');
  } else {
    grad.addColorStop(0, '#1B202C');
    grad.addColorStop(0.55, '#151923');
    grad.addColorStop(1, '#10131B');
  }

  drawRoundedRect(ctx, 4, 4, W - 8, H - 8, 22);
  ctx.fillStyle = grad;
  ctx.fill();

  // Brushed horizontal metal micro-lines
  for (let y = 14; y < H - 14; y += 6) {
    ctx.fillStyle = tier === 'gold' ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.018)';
    ctx.fillRect(14, y, W - 28, 1.5);
  }

  // Crisp top accent bar
  if (tier === 'gold') {
    ctx.fillStyle = 'rgba(255, 248, 224, 0.55)';
    ctx.fillRect(28, 14, W - 56, 5);
  } else if (tier === 'bronze') {
    ctx.fillStyle = '#E6B23C';
    ctx.fillRect(28, 14, W - 56, 5);
  } else if (tier === 'emerald') {
    ctx.fillStyle = '#34D399';
    ctx.fillRect(36, 14, W - 72, 4);
  } else {
    ctx.fillStyle = 'rgba(142, 149, 165, 0.35)';
    ctx.fillRect(40, 14, W - 80, 3);
  }

  // Inner machined border
  drawRoundedRect(ctx, 10, 10, W - 20, H - 20, 18);
  ctx.lineWidth = tier === 'gold' ? 4 : 3;
  ctx.strokeStyle =
    tier === 'gold'
      ? 'rgba(255, 245, 212, 0.65)'
      : tier === 'bronze'
        ? 'rgba(230, 178, 60, 0.72)'
        : tier === 'emerald'
          ? 'rgba(52, 211, 153, 0.38)'
          : 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();

  // Crisp centered multiplier typography
  const label = formatMultiplier(mult);
  const fontSize = label.length >= 4 ? 66 : 74;
  ctx.font = `700 ${fontSize}px "IBM Plex Mono", ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (tier === 'gold') {
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(255, 240, 194, 0.35)';
    ctx.strokeText(label, W / 2, H * 0.54);
    ctx.fillStyle = '#06070A';
    ctx.fillText(label, W / 2, H * 0.54);
  } else {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillText(label, W / 2, H * 0.54 + 3);
    ctx.fillStyle =
      tier === 'bronze' ? '#F0C156' : tier === 'emerald' ? '#34D399' : '#B5BCCB';
    ctx.fillText(label, W / 2, H * 0.54);
  }

  // Corner micro-rivets
  const rivetColor =
    tier === 'gold' ? 'rgba(11, 12, 14, 0.32)' : 'rgba(230, 178, 60, 0.32)';
  ctx.fillStyle = rivetColor;
  for (const [rx, ry] of [
    [26, 26],
    [W - 26, 26],
    [26, H - 26],
    [W - 26, H - 26],
  ]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function buildContactShadowTexture(): THREE.CanvasTexture {
  const S = 256;
  const [canvas, ctx] = createCanvas(S, S);
  const grad = ctx.createRadialGradient(S / 2, S / 2, S * 0.1, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
  grad.addColorStop(0.58, 'rgba(0, 0, 0, 0.42)');
  grad.addColorStop(0.85, 'rgba(0, 0, 0, 0.1)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Graceful 2D luxury canvas fallback preserving 100% of Plinko drops, peg flashes, and payouts */
function PlinkoStageFallback({
  rows,
  multipliers,
  activeDrops,
  onPegHit,
  onBallLanded,
}: {
  rows: number;
  multipliers: readonly number[];
  activeDrops: readonly PlinkoDropSpec[];
  onPegHit?: (ballId: string, row: number, col: number, segment: number) => void;
  onBallLanded?: (ballId: string, bucket: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const multsRef = useRef(multipliers);
  const onPegHitRef = useRef(onPegHit);
  const onBallLandedRef = useRef(onBallLanded);
  multsRef.current = multipliers;
  onPegHitRef.current = onPegHit;
  onBallLandedRef.current = onBallLanded;

  const ballsRef = useRef<
    Array<{
      id: string;
      steps: readonly number[];
      bucket: number;
      progress: number;
      lastRow: number;
    }>
  >([]);
  const knownIdsRef = useRef<Set<string>>(new Set());
  const flashesRef = useRef<Array<{ row: number; col: number; life: number }>>([]);
  const pulsesRef = useRef<number[]>(Array(rows + 1).fill(0));

  useEffect(() => {
    for (const drop of activeDrops) {
      if (!knownIdsRef.current.has(drop.id)) {
        knownIdsRef.current.add(drop.id);
        ballsRef.current.push({
          id: drop.id,
          steps: drop.steps,
          bucket: drop.bucket,
          progress: 0,
          lastRow: 0,
        });
      }
    }
  }, [activeDrops]);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (canvas && container) {
        const rect = container.getBoundingClientRect();
        const width = Math.max(240, Math.floor(rect.width));
        const height = Math.max(200, Math.floor(rect.height));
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

          const topMargin = Math.max(28, height * 0.09);
          const bottomBarH = Math.max(36, Math.min(44, height * 0.12));
          const pyramidH = Math.max(120, height - topMargin - bottomBarH - 36);
          const rowStep = pyramidH / rows;
          const colStep = Math.min((width - 44) / (rows + 1.4), rowStep * 1.18);
          const centerX = width / 2;
          const chuteY = topMargin - 16;
          const bucketY = topMargin + rows * rowStep + 10;
          const pegPos = (r: number, off: number) => ({
            x: centerX + off * colStep,
            y: topMargin + r * rowStep,
          });

          for (let i = flashesRef.current.length - 1; i >= 0; i -= 1) {
            flashesRef.current[i].life -= dt * 2.8;
            if (flashesRef.current[i].life <= 0) flashesRef.current.splice(i, 1);
          }
          for (let b = 0; b < pulsesRef.current.length; b += 1) {
            pulsesRef.current[b] = Math.max(0, pulsesRef.current[b] - dt * 2.4);
          }

          const pegR = Math.max(3.6, Math.min(5.2, colStep * 0.1));
          for (let r = 0; r < rows; r += 1) {
            const count = r + 3;
            for (let c = 0; c < count; c += 1) {
              const off = c - (count - 1) / 2;
              const { x, y } = pegPos(r, off);
              const fl = flashesRef.current.find((f) => f.row === r && f.col === c);
              if (fl) {
                ctx.beginPath();
                ctx.arc(x, y, pegR + (1 - fl.life) * 11, 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(230, 178, 60, ${fl.life * 0.6})`;
                ctx.lineWidth = 1.5;
                ctx.stroke();
              }
              ctx.beginPath();
              ctx.arc(x, y, pegR, 0, Math.PI * 2);
              ctx.fillStyle = fl ? '#F0C04F' : '#C89B3C';
              ctx.fill();
            }
          }

          const ballR = Math.max(5.5, Math.min(8, colStep * 0.155));
          for (let i = ballsRef.current.length - 1; i >= 0; i -= 1) {
            const b = ballsRef.current[i];
            b.progress += dt * BALL_SPEED;
            const seg = Math.floor(b.progress);
            const u = b.progress - seg;

            if (seg > b.lastRow && seg >= 1 && seg <= rows) {
              b.lastRow = seg;
              let off = 0;
              for (let s = 0; s < seg - 1; s += 1) {
                off += b.steps[s] === 1 ? 0.5 : -0.5;
              }
              const rowIdx = seg - 1;
              const colIdx = Math.round(off + (rowIdx + 2) / 2);
              flashesRef.current.push({ row: rowIdx, col: colIdx, life: 1 });
              onPegHitRef.current?.(b.id, rowIdx, colIdx, seg);
            }

            if (b.progress >= rows + 1) {
              pulsesRef.current[b.bucket] = 1;
              ballsRef.current.splice(i, 1);
              onBallLandedRef.current?.(b.id, b.bucket);
              continue;
            }

            let bx = centerX;
            let by = chuteY;
            if (seg === 0) {
              const target = pegPos(0, 0);
              by = chuteY + (target.y - ballR - chuteY) * (u * u);
            } else {
              let prevOff = 0;
              for (let s = 0; s < seg - 1; s += 1) {
                prevOff += b.steps[s] === 1 ? 0.5 : -0.5;
              }
              const dir = b.steps[seg - 1] === 1 ? 0.5 : -0.5;
              const nextOff = prevOff + dir;
              const startPt = pegPos(seg - 1, prevOff);
              const endPt =
                seg < rows
                  ? pegPos(seg, nextOff)
                  : { x: centerX + nextOff * colStep, y: bucketY + 4 };
              const startY = startPt.y - pegR - ballR * 0.4;
              const endY = seg < rows ? endPt.y - pegR - ballR * 0.4 : endPt.y;
              const xEase = 1 - Math.pow(1 - u, 1.55);
              const arc = Math.min(18, rowStep * 0.34) * 4 * u * (1 - u);
              bx = startPt.x + (endPt.x - startPt.x) * xEase;
              by = startY + (endY - startY) * (u * u * 0.65 + u * 0.35) - arc;
            }

            ctx.beginPath();
            ctx.arc(bx, by, ballR, 0, Math.PI * 2);
            ctx.fillStyle = '#E6B23C';
            ctx.fill();
          }

          const mults = multsRef.current;
          const slotW = Math.max(24, colStep - 5);
          const slotH = Math.min(36, bottomBarH - 4);
          for (let b = 0; b < mults.length; b += 1) {
            const cx = centerX + (b - rows / 2) * colStep;
            const pulse = pulsesRef.current[b] ?? 0;
            const sy = bucketY + Math.sin(pulse * Math.PI) * 5;
            const mult = mults[b];
            const tier = getBucketTier(mult);
            drawRoundedRect(ctx, cx - slotW / 2, sy, slotW, slotH, 6);
            ctx.fillStyle = tier === 'gold' ? '#E6B23C' : '#181C24';
            ctx.fill();
            ctx.strokeStyle = pulse > 0.02 ? '#F4F5F7' : 'rgba(230, 178, 60, 0.35)';
            ctx.lineWidth = pulse > 0.02 ? 1.8 : 1;
            ctx.stroke();
            ctx.font = `700 ${slotW < 34 ? 9.5 : 11}px "IBM Plex Mono", monospace`;
            ctx.fillStyle =
              tier === 'gold'
                ? '#0B0C0E'
                : tier === 'bronze'
                  ? '#E6B23C'
                  : tier === 'emerald'
                    ? '#34D399'
                    : '#8E95A5';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(formatMultiplier(mult), cx, sy + slotH / 2 + 0.5);
          }

          ctx.restore();
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [rows]);

  return (
    <div ref={containerRef} className="relative h-full w-full">
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}

export function ThreePlinkoStage({
  rows,
  multipliers,
  activeDrops,
  onPegHit,
  onBallLanded,
  className,
}: ThreePlinkoStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const onPegHitRef = useRef(onPegHit);
  const onBallLandedRef = useRef(onBallLanded);
  onPegHitRef.current = onPegHit;
  onBallLandedRef.current = onBallLanded;

  const multipliersRef = useRef<readonly number[]>(multipliers);
  multipliersRef.current = multipliers;

  // Queue of drops waiting to be spawned into the active Three.js scene
  const spawnQueueRef = useRef<PlinkoDropSpec[]>([]);
  const seenDropIdsRef = useRef<Set<string>>(new Set());
  const bucketSurfacesRef = useRef<BucketFaceSurface[]>([]);

  // Repaint bucket 3D metallic faceplates and casing materials whenever risk / multipliers change
  useEffect(() => {
    const surfaces = bucketSurfacesRef.current;
    if (!surfaces.length) return;
    for (let i = 0; i < surfaces.length && i < multipliers.length; i += 1) {
      const mult = multipliers[i];
      const tier = getBucketTier(mult);
      const surf = surfaces[i];
      paintBucketFaceplate(surf.ctx, mult);
      surf.texture.needsUpdate = true;
      surf.bodyMesh.material = tier === 'gold' ? surf.goldMat : surf.titaniumMat;
      surf.faceMat.metalness = tier === 'gold' ? 0.65 : 0.48;
    }
  }, [multipliers]);

  // Enqueue any newly added drop specs for 3D ball spawning
  useEffect(() => {
    for (const drop of activeDrops) {
      if (!seenDropIdsRef.current.has(drop.id)) {
        seenDropIdsRef.current.add(drop.id);
        spawnQueueRef.current.push(drop);
      }
    }
    // Keep seen set bounded once drops complete
    if (seenDropIdsRef.current.size > 200) {
      const activeIds = new Set(activeDrops.map((d) => d.id));
      for (const id of seenDropIdsRef.current) {
        if (!activeIds.has(id)) {
          seenDropIdsRef.current.delete(id);
        }
      }
    }
  }, [activeDrops]);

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
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const scene = new THREE.Scene();

    // Luxury architectural studio camera
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
    const camLookTarget = new THREE.Vector3(0, -0.05, 0.08);

    // Full RoomEnvironment PMREM IBL
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.08;
    roomEnv.dispose();
    pmrem.dispose();

    // Swiss Luxury Studio Lighting Stack (warm champagne shadow key + cool titanium fill + gold rim)
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.45);
    keyLight.position.set(3.4, 5.4, 6.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1.5;
    keyLight.shadow.camera.far = 18;
    keyLight.shadow.camera.left = -4.3;
    keyLight.shadow.camera.right = 4.3;
    keyLight.shadow.camera.top = 4.1;
    keyLight.shadow.camera.bottom = -4.1;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.022;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xaec4e0, 0.92);
    fillLight.position.set(-5.2, 2.2, 4.6);
    scene.add(fillLight);

    const goldRim = new THREE.PointLight(0xe6b23c, 5.0, 18, 1.5);
    goldRim.position.set(0.4, 4.2, -3.4);
    scene.add(goldRim);

    const bucketFill = new THREE.PointLight(0xffe9c2, 2.1, 11, 1.6);
    bucketFill.position.set(0, -2.5, 4.1);
    scene.add(bucketFill);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const slateTex = buildSlateBackboardTextures(rows, maxAnisotropy);
    const walnutTex = buildWalnutWoodTextures(maxAnisotropy);
    const shadowTex = buildContactShadowTexture();

    // Disposables tracker for deterministic full GPU cleanup
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [
      slateTex.map,
      slateTex.bumpMap,
      slateTex.roughnessMap,
      walnutTex.map,
      walnutTex.bumpMap,
      walnutTex.roughnessMap,
      shadowTex,
    ];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    // Shared Swiss Luxury PBR Material Kit
    const slateMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: slateTex.map,
        bumpMap: slateTex.bumpMap,
        bumpScale: 0.012,
        roughnessMap: slateTex.roughnessMap,
        roughness: 0.92,
        metalness: 0.14,
        envMapIntensity: 0.9,
      }),
    );

    const walnutMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: walnutTex.map,
        bumpMap: walnutTex.bumpMap,
        bumpScale: 0.016,
        roughnessMap: walnutTex.roughnessMap,
        roughness: 0.88,
        metalness: 0.05,
        clearcoat: 0.74,
        clearcoatRoughness: 0.15,
        envMapIntensity: 1.25,
      }),
    );

    const brushedTitaniumMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x232a39,
        metalness: 0.82,
        roughness: 0.34,
        envMapIntensity: 1.2,
      }),
    );

    const darkTitaniumMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x171c27,
        metalness: 0.76,
        roughness: 0.42,
        envMapIntensity: 1.05,
      }),
    );

    const champagneGoldMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        metalness: 0.94,
        roughness: 0.2,
        clearcoat: 0.35,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.48,
      }),
    );

    const brushedBrassMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9a438,
        metalness: 0.92,
        roughness: 0.28,
        envMapIntensity: 1.38,
      }),
    );

    const goldBallMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4c75c,
        metalness: 0.9,
        roughness: 0.16,
        envMapIntensity: 1.6,
      }),
    );

    // Main inclined luxury Plinko cabinet group
    const cabinetGroup = new THREE.Group();
    cabinetGroup.name = 'luxuryBrassPegPlinkoCabinet';
    cabinetGroup.rotation.x = -0.14; // Subtle architectural museum inclination
    scene.add(cabinetGroup);

    const bucketCount = rows + 1;
    const yBucketCenter = Y_TOP - rows * ROW_STEP - 0.14;
    const yBucketMouth = yBucketCenter + 0.27;
    const boardW = 6.38;
    const boardH = 5.88;
    const boardCenterY = 0.04;

    // 1. Sculpted Obsidian-Slate Backboard
    const backboardGeo = trackGeo(new RoundedBoxGeometry(boardW, boardH, 0.24, 3, 0.05));
    const backboardMesh = new THREE.Mesh(backboardGeo, slateMat);
    backboardMesh.position.set(0, boardCenterY, -0.12);
    backboardMesh.receiveShadow = true;
    backboardMesh.name = 'obsidianSlateBackboard';
    cabinetGroup.add(backboardMesh);

    // Subtle inlaid brushed-brass inner perimeter frame bars
    const hTrimGeo = trackGeo(new THREE.BoxGeometry(boardW - 0.26, 0.032, 0.025));
    const vTrimGeo = trackGeo(new THREE.BoxGeometry(0.032, boardH - 0.26, 0.025));
    const topTrim = new THREE.Mesh(hTrimGeo, brushedBrassMat);
    topTrim.position.set(0, boardCenterY + boardH / 2 - 0.14, 0.01);
    const botTrim = new THREE.Mesh(hTrimGeo, brushedBrassMat);
    botTrim.position.set(0, boardCenterY - boardH / 2 + 0.14, 0.01);
    const leftTrim = new THREE.Mesh(vTrimGeo, brushedBrassMat);
    leftTrim.position.set(-boardW / 2 + 0.14, boardCenterY, 0.01);
    const rightTrim = new THREE.Mesh(vTrimGeo, brushedBrassMat);
    rightTrim.position.set(boardW / 2 - 0.14, boardCenterY, 0.01);
    cabinetGroup.add(topTrim, botTrim, leftTrim, rightTrim);

    // 2. Turned Dark Mahogany / Walnut Outer Side Rails + Brushed Titanium Inner Liners
    const sideWalnutGeo = trackGeo(new RoundedBoxGeometry(0.34, boardH + 0.42, 0.56, 4, 0.06));
    const sideTiGeo = trackGeo(new RoundedBoxGeometry(0.16, boardH + 0.12, 0.42, 3, 0.03));

    for (const side of [-1, 1] as const) {
      const walnutRail = new THREE.Mesh(sideWalnutGeo, walnutMat);
      walnutRail.position.set(side * (boardW / 2 + 0.24), boardCenterY, 0.03);
      walnutRail.castShadow = true;
      walnutRail.receiveShadow = true;
      walnutRail.name = side < 0 ? 'leftWalnutRail' : 'rightWalnutRail';
      cabinetGroup.add(walnutRail);

      const tiRail = new THREE.Mesh(sideTiGeo, brushedTitaniumMat);
      tiRail.position.set(side * (boardW / 2 + 0.02), boardCenterY, 0.08);
      tiRail.castShadow = true;
      tiRail.receiveShadow = true;
      tiRail.name = side < 0 ? 'leftTitaniumRail' : 'rightTitaniumRail';
      cabinetGroup.add(tiRail);
    }

    // Top Crown Lintel (Walnut + Brushed Titanium + Champagne Bevel)
    const crownWalnutGeo = trackGeo(
      new RoundedBoxGeometry(boardW + 0.88, 0.34, 0.62, 4, 0.06),
    );
    const crownWalnut = new THREE.Mesh(crownWalnutGeo, walnutMat);
    crownWalnut.position.set(0, boardCenterY + boardH / 2 + 0.18, 0.04);
    crownWalnut.castShadow = true;
    crownWalnut.name = 'crownWalnutHeader';
    cabinetGroup.add(crownWalnut);

    const crownBrassBarGeo = trackGeo(new THREE.BoxGeometry(boardW + 0.56, 0.045, 0.52));
    const crownBrassBar = new THREE.Mesh(crownBrassBarGeo, champagneGoldMat);
    crownBrassBar.position.set(0, boardCenterY + boardH / 2 + 0.01, 0.07);
    cabinetGroup.add(crownBrassBar);

    // Bottom Heavy Plinth Apron housing the 9 Multiplier Buckets
    const plinthWalnutGeo = trackGeo(
      new RoundedBoxGeometry(boardW + 0.96, 0.42, 0.72, 4, 0.06),
    );
    const plinthWalnut = new THREE.Mesh(plinthWalnutGeo, walnutMat);
    plinthWalnut.position.set(0, yBucketCenter - 0.5, 0.06);
    plinthWalnut.receiveShadow = true;
    plinthWalnut.name = 'bottomWalnutPlinth';
    cabinetGroup.add(plinthWalnut);

    const plinthShelfGeo = trackGeo(new RoundedBoxGeometry(boardW + 0.12, 0.12, 0.54, 3, 0.025));
    const plinthShelf = new THREE.Mesh(plinthShelfGeo, darkTitaniumMat);
    plinthShelf.position.set(0, yBucketCenter - 0.3, 0.1);
    plinthShelf.receiveShadow = true;
    cabinetGroup.add(plinthShelf);

    const plinthGoldLipGeo = trackGeo(new THREE.BoxGeometry(boardW + 0.68, 0.038, 0.04));
    const plinthGoldLip = new THREE.Mesh(plinthGoldLipGeo, champagneGoldMat);
    plinthGoldLip.position.set(0, yBucketCenter - 0.32, 0.42);
    cabinetGroup.add(plinthGoldLip);

    // 22 Machined Brass Rivets along both vertical titanium rails and crown/plinth corners
    const rivetGeo = trackGeo(new THREE.SphereGeometry(0.036, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58));
    rivetGeo.rotateX(Math.PI / 2);
    const rivetPositions: Array<[number, number, number]> = [];
    for (const side of [-1, 1] as const) {
      const rx = side * (boardW / 2 + 0.02);
      for (let i = 0; i < 9; i += 1) {
        const ry = boardCenterY - boardH / 2 + 0.28 + (i / 8) * (boardH - 0.56);
        rivetPositions.push([rx, ry, 0.29]);
      }
      // Crown & plinth corner rivets
      rivetPositions.push([side * (boardW / 2 + 0.24), boardCenterY + boardH / 2 + 0.18, 0.35]);
      rivetPositions.push([side * (boardW / 2 + 0.24), yBucketCenter - 0.5, 0.42]);
    }
    const rivetInst = new THREE.InstancedMesh(rivetGeo, champagneGoldMat, rivetPositions.length);
    rivetInst.name = 'railBrassRivets';
    const dummy = new THREE.Object3D();
    for (let i = 0; i < rivetPositions.length; i += 1) {
      const [rx, ry, rz] = rivetPositions[i];
      dummy.position.set(rx, ry, rz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      rivetInst.setMatrixAt(i, dummy.matrix);
    }
    rivetInst.instanceMatrix.needsUpdate = true;
    cabinetGroup.add(rivetInst);

    // 3. Sculpted 3D Brushed-Brass Entry Chute / Dispenser Funnel at Top Center
    const chuteGroup = new THREE.Group();
    chuteGroup.position.set(0, Y_CHUTE, BALL_Z);
    chuteGroup.name = 'brassEntryChute';
    cabinetGroup.add(chuteGroup);

    const chuteProfile = [
      new THREE.Vector2(0.165, -0.14),
      new THREE.Vector2(0.215, -0.11),
      new THREE.Vector2(0.205, -0.02),
      new THREE.Vector2(0.275, 0.12),
      new THREE.Vector2(0.32, 0.22),
      new THREE.Vector2(0.22, 0.24),
      new THREE.Vector2(0.145, 0.14),
      new THREE.Vector2(0.135, -0.13),
    ];
    const chuteGeo = trackGeo(new THREE.LatheGeometry(chuteProfile, 36));
    const chuteMesh = new THREE.Mesh(chuteGeo, champagneGoldMat);
    chuteMesh.castShadow = true;
    chuteGroup.add(chuteMesh);

    const chuteMountGeo = trackGeo(new RoundedBoxGeometry(0.74, 0.22, 0.32, 3, 0.03));
    const chuteMount = new THREE.Mesh(chuteMountGeo, darkTitaniumMat);
    chuteMount.position.set(0, 0.18, -0.06);
    chuteGroup.add(chuteMount);

    const chutePulseMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xf7dda0,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      }),
    );
    const chutePulseGeo = trackGeo(new THREE.TorusGeometry(0.195, 0.016, 10, 32));
    const chutePulseRing = new THREE.Mesh(chutePulseGeo, chutePulseMat);
    chutePulseRing.rotation.x = Math.PI / 2;
    chutePulseRing.position.y = -0.125;
    chuteGroup.add(chutePulseRing);

    // 4. Pyramid of 3D Machined Brushed-Brass Cylindrical Pegs (InstancedMesh)
    const pegCoords: Array<{ row: number; col: number; x: number; y: number }> = [];
    const pegIndexMap = new Map<string, number>();
    for (let r = 0; r < rows; r += 1) {
      const count = r + 3;
      for (let c = 0; c < count; c += 1) {
        const offset = c - (count - 1) / 2;
        const x = offset * COL_STEP;
        const y = Y_TOP - r * ROW_STEP;
        const idx = pegCoords.length;
        pegCoords.push({ row: r, col: c, x, y });
        pegIndexMap.set(`${r}:${c}`, idx);
      }
    }
    const pegCount = pegCoords.length;

    const ferruleGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.092, 0.045, 16));
    ferruleGeo.rotateX(Math.PI / 2);

    const shaftGeo = trackGeo(new THREE.CylinderGeometry(PEG_RADIUS * 0.92, PEG_RADIUS, PEG_LENGTH, 18));
    shaftGeo.rotateX(Math.PI / 2);

    const capGeo = trackGeo(
      new THREE.SphereGeometry(PEG_RADIUS * 1.12, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
    );
    capGeo.rotateX(Math.PI / 2);

    const ferruleInst = new THREE.InstancedMesh(ferruleGeo, darkTitaniumMat, pegCount);
    const shaftInst = new THREE.InstancedMesh(shaftGeo, brushedBrassMat, pegCount);
    const capInst = new THREE.InstancedMesh(capGeo, champagneGoldMat, pegCount);
    shaftInst.castShadow = true;
    ferruleInst.name = 'pegMountingFerrules';
    shaftInst.name = 'machinedBrassPegShafts';
    capInst.name = 'champagneGoldPegCaps';

    for (let i = 0; i < pegCount; i += 1) {
      const { x, y } = pegCoords[i];
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);

      dummy.position.set(x, y, 0.02);
      dummy.updateMatrix();
      ferruleInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, y, PEG_LENGTH / 2 + 0.015);
      dummy.updateMatrix();
      shaftInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, y, PEG_LENGTH + 0.008);
      dummy.updateMatrix();
      capInst.setMatrixAt(i, dummy.matrix);
    }
    ferruleInst.instanceMatrix.needsUpdate = true;
    shaftInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    cabinetGroup.add(ferruleInst, shaftInst, capInst);

    // Peg strike flash pool (warm champagne expanding ring + bright cap pulse)
    const flashRingGeo = trackGeo(new THREE.RingGeometry(0.072, 0.104, 24));
    const flashCapGeo = trackGeo(new THREE.SphereGeometry(PEG_RADIUS * 1.32, 16, 12));
    const pegFlashes: PegFlashState[] = [];
    const flashRingMeshes: THREE.Mesh[] = [];
    const flashCapMeshes: THREE.Mesh[] = [];

    for (let i = 0; i < MAX_PEG_FLASHES; i += 1) {
      const rMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xf7dda0,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      const rMesh = new THREE.Mesh(flashRingGeo, rMat);
      rMesh.visible = false;
      cabinetGroup.add(rMesh);
      flashRingMeshes.push(rMesh);

      const cMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xfff2cc,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        }),
      );
      const cMesh = new THREE.Mesh(flashCapGeo, cMat);
      cMesh.visible = false;
      cabinetGroup.add(cMesh);
      flashCapMeshes.push(cMesh);

      pegFlashes.push({ active: false, pegIndex: -1, x: 0, y: 0, life: 0 });
    }

    const triggerPegFlash = (row: number, col: number) => {
      const pegIdx = pegIndexMap.get(`${row}:${col}`);
      if (pegIdx === undefined) return;
      const coord = pegCoords[pegIdx];
      // Reuse existing active flash on same peg or grab oldest/free slot
      let slot = pegFlashes.findIndex((f) => f.active && f.pegIndex === pegIdx);
      if (slot === -1) slot = pegFlashes.findIndex((f) => !f.active);
      if (slot === -1) {
        let minLife = Infinity;
        slot = 0;
        for (let i = 0; i < pegFlashes.length; i += 1) {
          if (pegFlashes[i].life < minLife) {
            minLife = pegFlashes[i].life;
            slot = i;
          }
        }
      }
      pegFlashes[slot] = { active: true, pegIndex: pegIdx, x: coord.x, y: coord.y, life: 1 };
    };

    // 5. Bottom Row of Sculpted 3D Metallic Multiplier Slot Buckets + Separator Fins
    const finGeo = trackGeo(new RoundedBoxGeometry(0.038, 0.56, 0.42, 2, 0.01));
    const finInst = new THREE.InstancedMesh(finGeo, brushedBrassMat, bucketCount + 1);
    finInst.name = 'bucketBrassSeparatorFins';
    for (let i = 0; i <= bucketCount; i += 1) {
      const fx = (i - bucketCount / 2) * COL_STEP;
      dummy.position.set(fx, yBucketCenter + 0.03, 0.14);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      finInst.setMatrixAt(i, dummy.matrix);
    }
    finInst.instanceMatrix.needsUpdate = true;
    cabinetGroup.add(finInst);

    const bucketBodyW = COL_STEP - 0.085;
    const bucketBodyH = 0.52;
    const bucketBodyD = 0.36;
    const bucketBodyGeo = trackGeo(
      new RoundedBoxGeometry(bucketBodyW, bucketBodyH, bucketBodyD, 3, 0.035),
    );
    const bucketFaceGeo = trackGeo(new THREE.PlaneGeometry(bucketBodyW - 0.035, bucketBodyH - 0.05));
    const bucketRimGeo = trackGeo(new THREE.BoxGeometry(bucketBodyW - 0.02, 0.036, bucketBodyD + 0.02));

    const bucketGroups: THREE.Group[] = [];
    const bucketRimMats: THREE.MeshStandardMaterial[] = [];
    const bucketSprings: BucketSpringState[] = [];
    const bucketSurfaces: BucketFaceSurface[] = [];
    const curMults = multipliersRef.current;

    for (let b = 0; b < bucketCount; b += 1) {
      const mult = curMults[b] ?? 1;
      const tier = getBucketTier(mult);
      const bx = (b - (bucketCount - 1) / 2) * COL_STEP;

      const bGroup = new THREE.Group();
      bGroup.position.set(bx, yBucketCenter, 0.15);
      bGroup.name = `multiplierBucket_${b}`;

      const bodyMat = tier === 'gold' ? champagneGoldMat : brushedTitaniumMat;
      const bodyMesh = new THREE.Mesh(bucketBodyGeo, bodyMat);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      bGroup.add(bodyMesh);

      const [fCan, fCtx] = createCanvas(256, 256);
      paintBucketFaceplate(fCtx, mult);
      const fTex = new THREE.CanvasTexture(fCan);
      fTex.colorSpace = THREE.SRGBColorSpace;
      fTex.anisotropy = maxAnisotropy;
      textures.push(fTex);
      const faceMat = trackMat(
        new THREE.MeshStandardMaterial({
          map: fTex,
          metalness: tier === 'gold' ? 0.65 : 0.48,
          roughness: 0.3,
          envMapIntensity: 1.15,
        }),
      );
      bucketSurfaces.push({
        canvas: fCan,
        ctx: fCtx,
        texture: fTex,
        bodyMesh,
        faceMat,
        goldMat: champagneGoldMat,
        titaniumMat: brushedTitaniumMat,
      });
      const faceMesh = new THREE.Mesh(bucketFaceGeo, faceMat);
      faceMesh.position.z = bucketBodyD / 2 + 0.004;
      bGroup.add(faceMesh);

      const rimMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xe6b23c,
          emissive: 0xe6b23c,
          emissiveIntensity: 0.08,
          metalness: 0.92,
          roughness: 0.22,
          envMapIntensity: 1.4,
        }),
      );
      bucketRimMats.push(rimMat);
      const rimMesh = new THREE.Mesh(bucketRimGeo, rimMat);
      rimMesh.position.y = bucketBodyH / 2 + 0.008;
      bGroup.add(rimMesh);

      cabinetGroup.add(bGroup);
      bucketGroups.push(bGroup);
      bucketSprings.push({ offsetY: 0, velY: 0, flash: 0 });
    }
    bucketSurfacesRef.current = bucketSurfaces;

    // 6. Simultaneous Multi-Ball 3D Sphere Pool + Instanced Golden Specular Trails
    const ballGeo = trackGeo(new THREE.SphereGeometry(BALL_RADIUS, 28, 22));
    const ballMeshes: THREE.Mesh[] = [];
    const poolInUse: boolean[] = Array(MAX_ACTIVE_BALLS).fill(false);

    for (let i = 0; i < MAX_ACTIVE_BALLS; i += 1) {
      const m = new THREE.Mesh(ballGeo, goldBallMat);
      m.castShadow = true;
      m.visible = false;
      m.name = `goldPlinkoSphere_${i}`;
      cabinetGroup.add(m);
      ballMeshes.push(m);
    }

    const trailBeadGeo = trackGeo(new THREE.SphereGeometry(0.055, 10, 8));
    const trailBeadMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xf4c85b,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    );
    const totalTrailInstances = MAX_ACTIVE_BALLS * TRAIL_PER_BALL;
    const trailInst = new THREE.InstancedMesh(trailBeadGeo, trailBeadMat, totalTrailInstances);
    trailInst.name = 'ballGoldTrailBeads';
    for (let i = 0; i < totalTrailInstances; i += 1) {
      dummy.position.set(0, -100, 0);
      dummy.scale.set(0.0001, 0.0001, 0.0001);
      dummy.updateMatrix();
      trailInst.setMatrixAt(i, dummy.matrix);
    }
    trailInst.instanceMatrix.needsUpdate = true;
    cabinetGroup.add(trailInst);

    // 7. Grounding Contact Shadow beneath Cabinet Plinth
    const floorShadowGeo = trackGeo(new THREE.PlaneGeometry(8.8, 3.2));
    const floorShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    );
    const floorShadow = new THREE.Mesh(floorShadowGeo, floorShadowMat);
    floorShadow.rotation.x = -Math.PI / 2;
    floorShadow.position.set(0, yBucketCenter - 0.72, 0.35);
    scene.add(floorShadow);

    // Responsive camera framing guaranteeing full cabinet visibility on every viewport aspect
    let baseCamDist = 11.4;
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);

      const aspect = w / h;
      camera.aspect = aspect;
      const vFovRad = THREE.MathUtils.degToRad(camera.fov);
      const fitHeightDist = (6.85 / 2) / Math.tan(vFovRad / 2);
      const fitWidthDist = (7.95 / 2) / (Math.tan(vFovRad / 2) * Math.max(0.65, aspect));
      baseCamDist = Math.max(fitHeightDist, fitWidthDist) + 0.55;
      camera.position.set(0, 0.42, baseCamDist);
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

    const simBalls: SimBall[] = [];
    let chuteGlow = 0;
    const pegPosXY = (r: number, offset: number) => ({
      x: offset * COL_STEP,
      y: Y_TOP - r * ROW_STEP,
    });

    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let rafId: number | null = null;
    let prevTs = performance.now();

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000));
      prevTs = now;
      const reducedMotion = Boolean(reducedMotionQuery?.matches);

      // Spawn any queued balls into available 3D sphere pool slots
      while (spawnQueueRef.current.length > 0) {
        const spec = spawnQueueRef.current.shift()!;
        let poolIdx = poolInUse.findIndex((used) => !used);
        if (poolIdx === -1) {
          // If more than 24 concurrent balls somehow queued, settle immediately to never lose a wager
          onBallLandedRef.current?.(spec.id, spec.bucket);
          continue;
        }
        poolInUse[poolIdx] = true;
        ballMeshes[poolIdx].visible = true;
        ballMeshes[poolIdx].scale.set(1, 1, 1);
        chuteGlow = 1;
        simBalls.push({
          id: spec.id,
          steps: spec.steps,
          bucket: spec.bucket,
          multiplier: spec.multiplier,
          progress: 0,
          lastRowHit: 0,
          landed: false,
          sinkTime: 0,
          poolIndex: poolIdx,
          x: 0,
          y: Y_CHUTE,
          z: BALL_Z,
          rotX: 0,
          rotZ: 0,
          trail: [],
          trailAccum: 0,
        });
      }

      // Chute launch accent decay
      chuteGlow = Math.max(0, chuteGlow - dt * 3.2);
      chutePulseMat.opacity = 0.16 + chuteGlow * 0.72;
      const chuteScale = 1 + chuteGlow * 0.08;
      chutePulseRing.scale.set(chuteScale, chuteScale, 1);

      // Update active balls along exact deterministic parabolic paths
      const speed = reducedMotion ? BALL_SPEED * 1.45 : BALL_SPEED;
      for (let i = simBalls.length - 1; i >= 0; i -= 1) {
        const ball = simBalls[i];
        const mesh = ballMeshes[ball.poolIndex];

        if (!ball.landed) {
          const prevX = ball.x;
          const prevY = ball.y;
          ball.progress += dt * speed;

          const seg = Math.floor(ball.progress);
          const u = ball.progress - seg;

          if (seg > ball.lastRowHit && seg >= 1 && seg <= rows) {
            ball.lastRowHit = seg;
            let off = 0;
            for (let s = 0; s < seg - 1; s += 1) {
              off += ball.steps[s] === 1 ? 0.5 : -0.5;
            }
            const rowIdx = seg - 1;
            const colIdx = Math.round(off + (rowIdx + 2) / 2);
            triggerPegFlash(rowIdx, colIdx);
            onPegHitRef.current?.(ball.id, rowIdx, colIdx, seg);
          }

          if (ball.progress >= rows + 1) {
            ball.landed = true;
            ball.sinkTime = 0;
            ball.x = (ball.bucket - (bucketCount - 1) / 2) * COL_STEP;
            ball.y = yBucketMouth;
            ball.z = BALL_Z;
            // Deliver crisp spring compression impulse to struck 3D bucket
            const sp = bucketSprings[ball.bucket];
            if (sp) {
              sp.velY -= 2.4;
              sp.flash = 1.0;
            }
            onBallLandedRef.current?.(ball.id, ball.bucket);
          } else if (seg === 0) {
            const target = pegPosXY(0, 0);
            const targetY = target.y + PEG_RADIUS + BALL_RADIUS * 0.88;
            ball.x = 0;
            ball.y = Y_CHUTE + (targetY - Y_CHUTE) * (u * u);
            ball.z = BALL_Z;
          } else {
            let prevOff = 0;
            for (let s = 0; s < seg - 1; s += 1) {
              prevOff += ball.steps[s] === 1 ? 0.5 : -0.5;
            }
            const dir = ball.steps[seg - 1] === 1 ? 0.5 : -0.5;
            const nextOff = prevOff + dir;

            const startPt = pegPosXY(seg - 1, prevOff);
            const endPt =
              seg < rows
                ? pegPosXY(seg, nextOff)
                : { x: nextOff * COL_STEP, y: yBucketMouth };

            const startY = startPt.y + PEG_RADIUS + BALL_RADIUS * 0.88;
            const endY =
              seg < rows ? endPt.y + PEG_RADIUS + BALL_RADIUS * 0.88 : yBucketMouth;

            const xEase = 1 - Math.pow(1 - u, 1.55);
            const bounceArc = (reducedMotion ? ROW_STEP * 0.22 : ROW_STEP * 0.42) * 4 * u * (1 - u);
            ball.x = startPt.x + (endPt.x - startPt.x) * xEase;
            ball.y = startY + (endY - startY) * (u * u * 0.65 + u * 0.35) + bounceArc;
            ball.z = BALL_Z + (reducedMotion ? 0 : Math.sin(u * Math.PI) * 0.036);
          }

          // Physically coherent sphere rolling spin
          const dx = ball.x - prevX;
          const dy = ball.y - prevY;
          ball.rotZ -= dx / BALL_RADIUS;
          ball.rotX -= dy / BALL_RADIUS;

          mesh.position.set(ball.x, ball.y, ball.z);
          mesh.rotation.set(ball.rotX, 0, ball.rotZ);

          // Sample specular golden trail beads at fixed time cadence
          ball.trailAccum += dt;
          if (ball.trailAccum >= 0.022) {
            ball.trailAccum = 0;
            ball.trail.unshift({ x: ball.x, y: ball.y, z: ball.z - 0.015 });
            if (ball.trail.length > TRAIL_PER_BALL) ball.trail.pop();
          }
        } else {
          // Smooth sink into the recessed bucket catch slot before releasing pool mesh
          ball.sinkTime += dt;
          const frac = Math.min(1, ball.sinkTime / SINK_DURATION);
          const sp = bucketSprings[ball.bucket];
          const bucketDip = sp ? sp.offsetY : 0;
          mesh.position.set(
            ball.x,
            yBucketMouth + bucketDip - frac * 0.24,
            BALL_Z - frac * 0.04,
          );
          const sc = Math.max(0.01, 1 - frac * 0.72);
          mesh.scale.set(sc, sc, sc);
          if (ball.trail.length > 0 && frac > 0.35) ball.trail.pop();

          if (frac >= 1) {
            mesh.visible = false;
            poolInUse[ball.poolIndex] = false;
            simBalls.splice(i, 1);
            continue;
          }
        }
      }

      // Update instanced trail beads in a single batch
      let trailUpdated = false;
      for (let bIdx = 0; bIdx < MAX_ACTIVE_BALLS; bIdx += 1) {
        const activeBall = simBalls.find((b) => b.poolIndex === bIdx);
        for (let t = 0; t < TRAIL_PER_BALL; t += 1) {
          const instIdx = bIdx * TRAIL_PER_BALL + t;
          if (activeBall && t < activeBall.trail.length && !reducedMotion) {
            const pt = activeBall.trail[t];
            const scale = (1 - (t + 0.5) / TRAIL_PER_BALL) * 0.92;
            dummy.position.set(pt.x, pt.y, pt.z);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(scale, scale, scale);
          } else {
            dummy.position.set(0, -100, 0);
            dummy.scale.set(0.0001, 0.0001, 0.0001);
          }
          dummy.updateMatrix();
          trailInst.setMatrixAt(instIdx, dummy.matrix);
          trailUpdated = true;
        }
      }
      if (trailUpdated) {
        trailInst.instanceMatrix.needsUpdate = true;
      }

      // Update peg impact champagne flash rings & cap scale micro-pulse
      let capsDirty = false;
      for (let i = 0; i < MAX_PEG_FLASHES; i += 1) {
        const fl = pegFlashes[i];
        const rMesh = flashRingMeshes[i];
        const cMesh = flashCapMeshes[i];
        if (!fl.active) continue;

        fl.life -= dt * 2.55;
        if (fl.life <= 0) {
          fl.active = false;
          rMesh.visible = false;
          cMesh.visible = false;
          if (fl.pegIndex >= 0) {
            const c = pegCoords[fl.pegIndex];
            dummy.position.set(c.x, c.y, PEG_LENGTH + 0.008);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            capInst.setMatrixAt(fl.pegIndex, dummy.matrix);
            capsDirty = true;
          }
          continue;
        }

        const inv = 1 - fl.life;
        rMesh.visible = true;
        rMesh.position.set(fl.x, fl.y, PEG_LENGTH + 0.025);
        const ringScale = 1 + inv * 2.35;
        rMesh.scale.set(ringScale, ringScale, 1);
        (rMesh.material as THREE.MeshBasicMaterial).opacity = fl.life * 0.78;

        cMesh.visible = true;
        cMesh.position.set(fl.x, fl.y, PEG_LENGTH + 0.014);
        const capPulse = 1 + fl.life * 0.25;
        cMesh.scale.set(capPulse, capPulse, capPulse);
        (cMesh.material as THREE.MeshBasicMaterial).opacity = fl.life * 0.72;

        if (fl.pegIndex >= 0) {
          const c = pegCoords[fl.pegIndex];
          const s = 1 + fl.life * 0.18;
          dummy.position.set(c.x, c.y, PEG_LENGTH + 0.008);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          capInst.setMatrixAt(fl.pegIndex, dummy.matrix);
          capsDirty = true;
        }
      }
      if (capsDirty) {
        capInst.instanceMatrix.needsUpdate = true;
      }

      // Update damped harmonic springs on all 9 3D multiplier slot buckets
      const springK = 195;
      const springDamp = 15.5;
      for (let b = 0; b < bucketCount; b += 1) {
        const sp = bucketSprings[b];
        const accel = -springK * sp.offsetY - springDamp * sp.velY;
        sp.velY += accel * dt;
        sp.offsetY += sp.velY * dt;
        sp.offsetY = Math.max(-0.18, Math.min(0.06, sp.offsetY));
        if (Math.abs(sp.offsetY) < 0.0005 && Math.abs(sp.velY) < 0.001) {
          sp.offsetY = 0;
          sp.velY = 0;
        }
        sp.flash = Math.max(0, sp.flash - dt * 2.2);

        const bGroup = bucketGroups[b];
        bGroup.position.y = yBucketCenter + sp.offsetY;
        const rimMat = bucketRimMats[b];
        rimMat.emissiveIntensity = 0.08 + sp.flash * 1.45;
      }

      // Subtle hover parallax for tactile 3D peg depth
      const damp = 1 - Math.exp(-dt * 6.5);
      pointer.sx += (pointer.x - pointer.sx) * damp;
      pointer.sy += (pointer.y - pointer.sy) * damp;
      const parX = reducedMotion ? 0 : pointer.sx * 0.46;
      const parY = reducedMotion ? 0 : -pointer.sy * 0.24;

      camera.position.set(parX, 0.42 + parY, baseCamDist);
      camera.lookAt(camLookTarget);

      // Subtle rim light breathing when spheres are active
      const targetRim = simBalls.length > 0 ? 6.2 : 4.8;
      goldRim.intensity += (targetRim - goldRim.intensity) * (1 - Math.exp(-dt * 5));

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      // Preserve any in-flight unsettled drops across remounts
      for (const b of simBalls) {
        if (!b.landed) {
          spawnQueueRef.current.push({
            id: b.id,
            steps: b.steps,
            bucket: b.bucket,
            multiplier: b.multiplier,
          });
        }
      }
      ro.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      bucketSurfacesRef.current = [];

      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
      for (const tex of textures) tex.dispose();
      envRT.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, [rows]);

  if (webglFailed) {
    return (
      <div className={['relative overflow-hidden', className ?? ''].join(' ')}>
        <PlinkoStageFallback
          rows={rows}
          multipliers={multipliers}
          activeDrops={activeDrops}
          onPegHit={onPegHit}
          onBallLanded={onBallLanded}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      aria-label="Interactive 3D Luxury Brass-Peg Plinko Cabinet"
      className={['relative select-none overflow-hidden', className ?? ''].join(' ')}
    />
  );
}

export default ThreePlinkoStage;
