import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type CoinFace = 'heads' | 'tails';

export interface ThreeCoinStageProps {
  /** Target or displayed face ('heads' -> rotation.x = +PI/2, 'tails' -> rotation.x = -PI/2) */
  face: CoinFace;
  /** Incrementing trigger (> 0) that launches a high-RPM 3D vertical toss & spin */
  flipTrigger: number;
  /** Whether a flip animation / decryption round is active */
  flipping: boolean;
  /** Outcome cue for subtle pedestal rim & lighting feedback */
  outcome?: 'win' | 'loss' | null;
  /** Optional click callback on the 3D medallion stage */
  onCoinClick?: () => void;
  /** Optional wrapper className */
  className?: string;
}

interface CoinFaceTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

const TEX_SIZE = 1024;
const HALF = TEX_SIZE / 2;

function createCanvasPair(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_SIZE;
  canvas.height = TEX_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable');
  }
  return [canvas, ctx];
}

function drawCurvedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  radius: number,
  centerAngle: number,
  letterStep: number,
  invertBottom = false,
) {
  ctx.save();
  ctx.translate(HALF, HALF);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const totalSpan = (text.length - 1) * letterStep;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const offset = -totalSpan / 2 + i * letterStep;
    const angle = invertBottom ? centerAngle - offset : centerAngle + offset;

    ctx.save();
    ctx.rotate(angle);
    if (invertBottom) {
      ctx.translate(0, radius);
      ctx.fillText(ch, 0, 0);
    } else {
      ctx.translate(0, -radius);
      ctx.fillText(ch, 0, 0);
    }
    ctx.restore();
  }
  ctx.restore();
}

function traceZPath(ctx: CanvasRenderingContext2D, scale = 1) {
  ctx.save();
  ctx.translate(HALF, HALF - 16 * scale);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.moveTo(-168, -168);
  ctx.lineTo(168, -168);
  ctx.lineTo(168, -94);
  ctx.lineTo(-42, 94);
  ctx.lineTo(168, 94);
  ctx.lineTo(168, 168);
  ctx.lineTo(-168, 168);
  ctx.lineTo(-168, 94);
  ctx.lineTo(42, -94);
  ctx.lineTo(-168, -94);
  ctx.closePath();
  ctx.restore();
}

function buildHeadsTextures(maxAnisotropy: number): CoinFaceTextureSet {
  const [colorCanvas, cCtx] = createCanvasPair();
  const [bumpCanvas, bCtx] = createCanvasPair();
  const [roughCanvas, rCtx] = createCanvasPair();
  const [metalCanvas, mCtx] = createCanvasPair();

  // --- Base recessed dark obsidian-bronze field ---
  const baseGrad = cCtx.createRadialGradient(HALF * 0.85, HALF * 0.78, 30, HALF, HALF, HALF);
  baseGrad.addColorStop(0, '#262016');
  baseGrad.addColorStop(0.55, '#15120D');
  baseGrad.addColorStop(0.88, '#0D0B09');
  baseGrad.addColorStop(1, '#1F180D');
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Neutral low-height field for bump, satin roughness (~0.56 -> 143), low-mid metalness (~0.42 -> 108)
  bCtx.fillStyle = '#303030';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#929292';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  mCtx.fillStyle = '#686868';
  mCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Concentric brushed lathe grooves in recessed dish
  for (let r = 80; r < 430; r += 5) {
    const shade = r % 10 === 0 ? 'rgba(245, 184, 65, 0.045)' : 'rgba(0, 0, 0, 0.14)';
    cCtx.strokeStyle = shade;
    cCtx.lineWidth = 1.5;
    cCtx.beginPath();
    cCtx.arc(HALF, HALF, r, 0, Math.PI * 2);
    cCtx.stroke();

    bCtx.strokeStyle = r % 10 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)';
    bCtx.lineWidth = 1.5;
    bCtx.beginPath();
    bCtx.arc(HALF, HALF, r, 0, Math.PI * 2);
    bCtx.stroke();
  }

  // Outer burnished 24k gold bezel ring
  const goldRingGrad = cCtx.createLinearGradient(80, 80, TEX_SIZE - 80, TEX_SIZE - 80);
  goldRingGrad.addColorStop(0, '#FFF1BA');
  goldRingGrad.addColorStop(0.35, '#F5B841');
  goldRingGrad.addColorStop(0.7, '#C48114');
  goldRingGrad.addColorStop(1, '#FFE28A');

  const drawGoldRing = (radius: number, lineWidth: number, bumpHex: string) => {
    cCtx.strokeStyle = goldRingGrad;
    cCtx.lineWidth = lineWidth;
    cCtx.beginPath();
    cCtx.arc(HALF, HALF, radius, 0, Math.PI * 2);
    cCtx.stroke();

    bCtx.strokeStyle = bumpHex;
    bCtx.lineWidth = lineWidth;
    bCtx.beginPath();
    bCtx.arc(HALF, HALF, radius, 0, Math.PI * 2);
    bCtx.stroke();

    rCtx.strokeStyle = '#303030'; // polished gold ~0.19 roughness
    rCtx.lineWidth = lineWidth;
    rCtx.beginPath();
    rCtx.arc(HALF, HALF, radius, 0, Math.PI * 2);
    rCtx.stroke();

    mCtx.strokeStyle = '#F8F8F8'; // ~0.97 metalness
    mCtx.lineWidth = lineWidth;
    mCtx.beginPath();
    mCtx.arc(HALF, HALF, radius, 0, Math.PI * 2);
    mCtx.stroke();
  };

  drawGoldRing(474, 42, '#D8D8D8');
  drawGoldRing(430, 8, '#C8C8C8');
  drawGoldRing(356, 4.5, '#A8A8A8');

  // 72 precision denticle beads around the sovereign inner rim
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const x = HALF + Math.cos(a) * 448;
    const y = HALF + Math.sin(a) * 448;
    const isCardinal = i % 18 === 0;
    const rad = isCardinal ? 8.5 : 5;

    for (const [ctx, fill] of [
      [cCtx, isCardinal ? '#FFF3C4' : '#F5B841'],
      [bCtx, isCardinal ? '#FFFFFF' : '#E0E0E0'],
      [rCtx, '#242424'],
      [mCtx, '#FFFFFF'],
    ] as const) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 4 cardinal diamond inlays on inner compass ring
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const cx = HALF + Math.cos(a) * 356;
    const cy = HALF + Math.sin(a) * 356;
    for (const [ctx, fill] of [
      [cCtx, '#FFF2BE'],
      [bCtx, '#F0F0F0'],
      [rCtx, '#202020'],
      [mCtx, '#FFFFFF'],
    ] as const) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a + Math.PI / 4);
      ctx.fillStyle = fill;
      ctx.fillRect(-9, -9, 18, 18);
      ctx.restore();
    }
  }

  // Recessed shadow halo behind Z for dramatic minted depth
  cCtx.save();
  traceZPath(cCtx, 1.04);
  cCtx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  cCtx.fill();
  cCtx.restore();

  // Raised embossed Gold Z emblem
  const zGrad = cCtx.createLinearGradient(HALF - 170, HALF - 180, HALF + 170, HALF + 160);
  zGrad.addColorStop(0, '#FFF6D1');
  zGrad.addColorStop(0.28, '#F9C95C');
  zGrad.addColorStop(0.62, '#E5A124');
  zGrad.addColorStop(1, '#B3730D');

  traceZPath(cCtx, 1.0);
  cCtx.fillStyle = zGrad;
  cCtx.fill();
  cCtx.strokeStyle = '#FFF5CC';
  cCtx.lineWidth = 6;
  cCtx.stroke();

  // Inner chamfer bevel highlight on Z
  traceZPath(cCtx, 0.91);
  cCtx.strokeStyle = 'rgba(255, 248, 214, 0.42)';
  cCtx.lineWidth = 3;
  cCtx.stroke();

  // Z Bump map (multi-stepped bevel so PBR lights sculpt real 3D relief)
  traceZPath(bCtx, 1.015);
  bCtx.fillStyle = '#9A9A9A';
  bCtx.fill();
  traceZPath(bCtx, 0.985);
  bCtx.fillStyle = '#DEDEDE';
  bCtx.fill();
  traceZPath(bCtx, 0.92);
  bCtx.fillStyle = '#FFFFFF';
  bCtx.fill();

  // Z Roughness (mirror-burnished gold ~0.16) & Metalness (~0.98)
  traceZPath(rCtx, 1.0);
  rCtx.fillStyle = '#282828';
  rCtx.fill();
  traceZPath(mCtx, 1.0);
  mCtx.fillStyle = '#FAFAFA';
  mCtx.fill();

  // Curved engraved coin legends
  const legendFont = '700 32px "IBM Plex Mono", ui-monospace, monospace';
  const bottomFont = '700 38px "Space Grotesk", ui-sans-serif, sans-serif';
  for (const [ctx, fill] of [
    [cCtx, '#F5C458'],
    [bCtx, '#D4D4D4'],
    [rCtx, '#323232'],
    [mCtx, '#F5F5F5'],
  ] as const) {
    ctx.fillStyle = fill;
    ctx.font = legendFont;
    drawCurvedText(ctx, 'SOVEREIGN · FHEVM', 392, 0, 0.088, false);
    ctx.font = bottomFont;
    drawCurvedText(ctx, 'HEADS', 390, 0, 0.115, true);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = maxAnisotropy;

  const metalnessMap = new THREE.CanvasTexture(metalCanvas);
  metalnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap, metalnessMap };
}

function buildTailsTextures(maxAnisotropy: number): CoinFaceTextureSet {
  const [colorCanvas, cCtx] = createCanvasPair();
  const [bumpCanvas, bCtx] = createCanvasPair();
  const [roughCanvas, rCtx] = createCanvasPair();
  const [metalCanvas, mCtx] = createCanvasPair();
  const [emissiveCanvas, eCtx] = createCanvasPair();

  // Deep smoked obsidian vault dish
  const baseGrad = cCtx.createRadialGradient(HALF * 0.88, HALF * 0.8, 28, HALF, HALF, HALF);
  baseGrad.addColorStop(0, '#1B2528');
  baseGrad.addColorStop(0.55, '#101419');
  baseGrad.addColorStop(0.88, '#090B0E');
  baseGrad.addColorStop(1, '#141920');
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  bCtx.fillStyle = '#2C2C2C';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#9C9C9C'; // matte anodized obsidian (~0.61)
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  mCtx.fillStyle = '#555555';
  mCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Subtle machined radial cipher grid
  cCtx.strokeStyle = 'rgba(46, 229, 157, 0.065)';
  cCtx.lineWidth = 1.5;
  bCtx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  bCtx.lineWidth = 1.5;
  for (let r = 90; r <= 360; r += 45) {
    cCtx.beginPath();
    cCtx.arc(HALF, HALF, r, 0, Math.PI * 2);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.arc(HALF, HALF, r, 0, Math.PI * 2);
    bCtx.stroke();
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x1 = HALF + Math.cos(a) * 160;
    const y1 = HALF + Math.sin(a) * 160;
    const x2 = HALF + Math.cos(a) * 356;
    const y2 = HALF + Math.sin(a) * 356;
    cCtx.beginPath();
    cCtx.moveTo(x1, y1);
    cCtx.lineTo(x2, y2);
    cCtx.stroke();
  }

  // Outer brushed champagne-titanium bezel ring
  const rimGrad = cCtx.createLinearGradient(80, 80, TEX_SIZE - 80, TEX_SIZE - 80);
  rimGrad.addColorStop(0, '#E8D5A8');
  rimGrad.addColorStop(0.4, '#A89468');
  rimGrad.addColorStop(0.75, '#4A5263');
  rimGrad.addColorStop(1, '#D6B772');

  for (const [radius, lw, bHex] of [
    [474, 42, '#D0D0D0'],
    [430, 7, '#B8B8B8'],
    [356, 4, '#969696'],
  ] as const) {
    cCtx.strokeStyle = rimGrad;
    cCtx.lineWidth = lw;
    cCtx.beginPath();
    cCtx.arc(HALF, HALF, radius, 0, Math.PI * 2);
    cCtx.stroke();

    bCtx.strokeStyle = bHex;
    bCtx.lineWidth = lw;
    bCtx.beginPath();
    bCtx.arc(HALF, HALF, radius, 0, Math.PI * 2);
    bCtx.stroke();

    rCtx.strokeStyle = '#3C3C3C';
    rCtx.lineWidth = lw;
    rCtx.beginPath();
    rCtx.arc(HALF, HALF, radius, 0, Math.PI * 2);
    rCtx.stroke();

    mCtx.strokeStyle = '#E6E6E6';
    mCtx.lineWidth = lw;
    mCtx.beginPath();
    mCtx.arc(HALF, HALF, radius, 0, Math.PI * 2);
    mCtx.stroke();
  }

  // 72 rim denticles with 12 glowing cipher-mint index ticks
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const x = HALF + Math.cos(a) * 448;
    const y = HALF + Math.sin(a) * 448;
    const isCipherTick = i % 6 === 0;
    const rad = isCipherTick ? 7.2 : 4.5;

    cCtx.fillStyle = isCipherTick ? '#2EE59D' : '#8A92A3';
    cCtx.beginPath();
    cCtx.arc(x, y, rad, 0, Math.PI * 2);
    cCtx.fill();

    bCtx.fillStyle = isCipherTick ? '#F0F0F0' : '#BDBDBD';
    bCtx.beginPath();
    bCtx.arc(x, y, rad, 0, Math.PI * 2);
    bCtx.fill();

    rCtx.fillStyle = isCipherTick ? '#242424' : '#424242';
    rCtx.beginPath();
    rCtx.arc(x, y, rad, 0, Math.PI * 2);
    rCtx.fill();

    mCtx.fillStyle = isCipherTick ? '#C8C8C8' : '#E2E2E2';
    mCtx.beginPath();
    mCtx.arc(x, y, rad, 0, Math.PI * 2);
    mCtx.fill();

    if (isCipherTick) {
      eCtx.fillStyle = '#2EE59D';
      eCtx.beginPath();
      eCtx.arc(x, y, rad * 0.9, 0, Math.PI * 2);
      eCtx.fill();
    }
  }

  // Sculpted Vault Pentagon Shield outline
  const traceVaultShield = (ctx: CanvasRenderingContext2D, scale: number) => {
    const pts: readonly [number, number][] = [
      [0, -210],
      [182, -74],
      [120, 178],
      [-120, 178],
      [-182, -74],
    ];
    ctx.save();
    ctx.translate(HALF, HALF - 8);
    ctx.scale(scale, scale);
    ctx.beginPath();
    pts.forEach(([px, py], idx) => {
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.restore();
  };

  // Recessed shield backing
  traceVaultShield(cCtx, 1.0);
  cCtx.fillStyle = '#0D1518';
  cCtx.fill();
  cCtx.strokeStyle = '#2EE59D';
  cCtx.lineWidth = 14;
  cCtx.stroke();

  traceVaultShield(bCtx, 1.0);
  bCtx.fillStyle = '#525252';
  bCtx.fill();
  bCtx.strokeStyle = '#E8E8E8';
  bCtx.lineWidth = 16;
  bCtx.stroke();

  traceVaultShield(rCtx, 1.0);
  rCtx.strokeStyle = '#222222';
  rCtx.lineWidth = 16;
  rCtx.stroke();

  traceVaultShield(mCtx, 1.0);
  mCtx.strokeStyle = '#DCDCDC';
  mCtx.lineWidth = 16;
  mCtx.stroke();

  traceVaultShield(eCtx, 1.0);
  eCtx.strokeStyle = '#2EE59D';
  eCtx.lineWidth = 8;
  eCtx.stroke();

  // Inner faceted Cipher Diamond Prism
  const tracePrism = (ctx: CanvasRenderingContext2D, scale: number) => {
    ctx.save();
    ctx.translate(HALF, HALF - 6);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.moveTo(0, -138);
    ctx.lineTo(106, 0);
    ctx.lineTo(0, 138);
    ctx.lineTo(-106, 0);
    ctx.closePath();
    ctx.restore();
  };

  const prismGrad = cCtx.createLinearGradient(HALF - 110, HALF - 140, HALF + 110, HALF + 140);
  prismGrad.addColorStop(0, '#C8FFEA');
  prismGrad.addColorStop(0.45, '#2EE59D');
  prismGrad.addColorStop(1, '#0C7D50');

  tracePrism(cCtx, 1.0);
  cCtx.fillStyle = prismGrad;
  cCtx.fill();

  // Facet split highlight lines inside diamond
  cCtx.save();
  cCtx.translate(HALF, HALF - 6);
  cCtx.beginPath();
  cCtx.moveTo(0, -138);
  cCtx.lineTo(106, 0);
  cCtx.lineTo(0, -12);
  cCtx.closePath();
  cCtx.fillStyle = 'rgba(220, 255, 242, 0.45)';
  cCtx.fill();

  cCtx.beginPath();
  cCtx.moveTo(0, 138);
  cCtx.lineTo(-106, 0);
  cCtx.lineTo(0, -12);
  cCtx.closePath();
  cCtx.fillStyle = 'rgba(6, 56, 36, 0.42)';
  cCtx.fill();
  cCtx.restore();

  tracePrism(bCtx, 1.0);
  bCtx.fillStyle = '#D8D8D8';
  bCtx.fill();
  tracePrism(bCtx, 0.62);
  bCtx.fillStyle = '#FFFFFF';
  bCtx.fill();

  tracePrism(rCtx, 1.0);
  rCtx.fillStyle = '#202020';
  rCtx.fill();

  tracePrism(mCtx, 1.0);
  mCtx.fillStyle = '#B8B8B8';
  mCtx.fill();

  tracePrism(eCtx, 0.92);
  eCtx.strokeStyle = '#9EFFD6';
  eCtx.lineWidth = 7;
  eCtx.stroke();
  tracePrism(eCtx, 0.48);
  eCtx.fillStyle = '#2EE59D';
  eCtx.fill();

  // Curved engraved legends
  const legendFont = '700 32px "IBM Plex Mono", ui-monospace, monospace';
  const bottomFont = '700 38px "Space Grotesk", ui-sans-serif, sans-serif';
  for (const [ctx, fill] of [
    [cCtx, '#2EE59D'],
    [bCtx, '#D0D0D0'],
    [rCtx, '#303030'],
    [mCtx, '#DCE4EA'],
  ] as const) {
    ctx.fillStyle = fill;
    ctx.font = legendFont;
    drawCurvedText(ctx, 'THRESHOLD · KMS', 392, 0, 0.09, false);
    ctx.font = bottomFont;
    drawCurvedText(ctx, 'TAILS', 390, 0, 0.115, true);
  }
  eCtx.fillStyle = '#1FAF75';
  eCtx.font = bottomFont;
  drawCurvedText(eCtx, 'TAILS', 390, 0, 0.115, true);

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = maxAnisotropy;

  const metalnessMap = new THREE.CanvasTexture(metalCanvas);
  metalnessMap.anisotropy = maxAnisotropy;

  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap, metalnessMap, emissiveMap };
}

function buildReededEdgeTextures(): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 256;
  const h = 32;
  const bCanvas = document.createElement('canvas');
  bCanvas.width = w;
  bCanvas.height = h;
  const bCtx = bCanvas.getContext('2d')!;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d')!;

  const grooves = 16;
  const step = w / grooves;
  for (let i = 0; i < grooves; i++) {
    const x = i * step;
    const grad = bCtx.createLinearGradient(x, 0, x + step, 0);
    grad.addColorStop(0, '#222222');
    grad.addColorStop(0.28, '#EAEAEA');
    grad.addColorStop(0.55, '#FFFFFF');
    grad.addColorStop(0.85, '#B0B0B0');
    grad.addColorStop(1, '#222222');
    bCtx.fillStyle = grad;
    bCtx.fillRect(x, 0, step + 0.5, h);

    const rGrad = rCtx.createLinearGradient(x, 0, x + step, 0);
    rGrad.addColorStop(0, '#787878');
    rGrad.addColorStop(0.45, '#262626');
    rGrad.addColorStop(1, '#787878');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(x, 0, step + 0.5, h);
  }

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.repeat.set(10, 1);

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.repeat.set(10, 1);

  return { bumpMap, roughnessMap };
}

function buildContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.36)');
  grad.addColorStop(0.8, 'rgba(0, 0, 0, 0.08)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function targetAngleForFace(face: CoinFace): number {
  return face === 'heads' ? Math.PI / 2 : -Math.PI / 2;
}

function normalizeAngleDiff(target: number, current: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/** Graceful 2D sculpted fallback when WebGL is unavailable */
function CoinStageFallback({
  face,
  flipping,
  onCoinClick,
}: {
  face: CoinFace;
  flipping: boolean;
  onCoinClick?: () => void;
}) {
  const isHeads = face === 'heads';
  return (
    <button
      type="button"
      onClick={onCoinClick}
      aria-label={`Sovereign Z-Coin showing ${face}`}
      className={[
        'relative flex h-44 w-44 sm:h-52 sm:w-52 items-center justify-center rounded-full p-2.5 transition-transform duration-500 cursor-pointer',
        isHeads
          ? 'bg-[radial-gradient(circle_at_30%_24%,#FFF3C2_0%,#F5B841_42%,#B97810_82%,#6D4305_100%)] shadow-[0_20px_48px_rgba(0,0,0,0.65)]'
          : 'bg-[radial-gradient(circle_at_30%_24%,#434B5E_0%,#1F2430_45%,#101216_85%,#07080A_100%)] border border-[#2EE59D]/45 shadow-[0_20px_48px_rgba(0,0,0,0.7)]',
        flipping ? 'scale-105 animate-pulse' : '',
      ].join(' ')}
    >
      <div className="flex h-full w-full flex-col items-center justify-center rounded-full border border-white/15 bg-[#0D0F13]">
        <span
          className={[
            'font-display text-5xl font-bold',
            isHeads ? 'text-[#F5B841]' : 'text-[#2EE59D]',
          ].join(' ')}
        >
          {isHeads ? 'Z' : 'FHE'}
        </span>
        <span
          className={[
            'mt-1 font-mono text-[10px] font-semibold tracking-[0.22em]',
            isHeads ? 'text-[#F5B841]' : 'text-[#2EE59D]',
          ].join(' ')}
        >
          {isHeads ? 'HEADS' : 'TAILS'}
        </span>
      </div>
    </button>
  );
}

export function ThreeCoinStage({
  face,
  flipTrigger,
  flipping,
  outcome = null,
  onCoinClick,
  className,
}: ThreeCoinStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  // Mutable animation & state refs accessed inside the Three.js rAF loop (zero React re-init)
  const animStateRef = useRef({
    targetFace: face,
    outcome,
    flipping,
    flipActive: false,
    flipStartTime: 0,
    flipDuration: 950,
    startRotX: targetAngleForFace(face),
    endRotX: targetAngleForFace(face),
    currentRotX: targetAngleForFace(face),
    pointerX: 0,
    pointerY: 0,
    smoothPointerX: 0,
    smoothPointerY: 0,
    lastTrigger: flipTrigger,
  });

  // Sync props into mutable ref & trigger high-RPM toss when flipTrigger increments
  useEffect(() => {
    const s = animStateRef.current;
    s.targetFace = face;
    s.outcome = outcome;
    s.flipping = flipping;

    if (flipTrigger > 0 && flipTrigger !== s.lastTrigger) {
      s.lastTrigger = flipTrigger;
      const baseTarget = targetAngleForFace(face);
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      s.startRotX = s.currentRotX;
      if (reducedMotion) {
        s.endRotX = s.currentRotX + normalizeAngleDiff(baseTarget, s.currentRotX);
        s.flipDuration = 420;
      } else {
        // 4 full forward revolutions + exact landing angle (Heads = +PI/2, Tails = -PI/2)
        const currentMod =
          ((s.currentRotX % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const targetMod =
          ((baseTarget % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        let delta = targetMod - currentMod;
        if (delta < 0) delta += Math.PI * 2;
        s.endRotX = s.currentRotX + Math.PI * 2 * 4 + delta;
        s.flipDuration = 950;
      }
      s.flipStartTime = performance.now();
      s.flipActive = true;
    }
  }, [face, flipTrigger, flipping, outcome]);

  // Mount Three.js WebGL scene once and cleanly dispose everything on unmount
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
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 40);
    camera.position.set(0, 0.32, 7.9);
    camera.lookAt(0, 0.02, 0);

    // Neutral studio IBL reflections via PMREMGenerator + RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.96;
    roomEnv.dispose();
    pmrem.dispose();

    // Monaco Carbon & Burnished Amber Studio Lighting Rig
    const warmKey = new THREE.DirectionalLight(0xffe0a3, 2.35);
    warmKey.position.set(3.4, 4.4, 4.8);
    scene.add(warmKey);

    const softFill = new THREE.DirectionalLight(0x96b6d8, 0.65);
    softFill.position.set(-3.8, 1.4, 3.2);
    scene.add(softFill);

    // Signature #2EE59D Cipher Rim Light + Secondary Warm Gold Back Rim
    const cipherRim = new THREE.PointLight(0x2ee59d, 4.6, 14, 1.5);
    cipherRim.position.set(-2.9, -1.5, -2.4);
    scene.add(cipherRim);

    const goldRim = new THREE.PointLight(0xf5b841, 3.2, 14, 1.5);
    goldRim.position.set(2.9, 2.2, -2.2);
    scene.add(goldRim);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const headsTex = buildHeadsTextures(maxAnisotropy);
    const tailsTex = buildTailsTextures(maxAnisotropy);
    const reededTex = buildReededEdgeTextures();
    const shadowTex = buildContactShadowTexture();

    // Sovereign Medallion Assembly
    const coinPivot = new THREE.Group();
    const baseY = -0.14;
    coinPivot.position.set(0, baseY, 0);
    scene.add(coinPivot);

    const coinRadius = 1.34;
    const coinHeight = 0.185;
    const coreGeo = new THREE.CylinderGeometry(coinRadius, coinRadius, coinHeight, 72, 1, false);

    // Remap top & bottom cap UVs so HEADS (rotation.x=+PI/2) and TAILS (rotation.x=-PI/2) read upright
    const posAttr = coreGeo.attributes.position;
    const normAttr = coreGeo.attributes.normal;
    const uvAttr = coreGeo.attributes.uv;
    for (let i = 0; i < posAttr.count; i++) {
      const ny = normAttr.getY(i);
      if (ny > 0.5) {
        uvAttr.setXY(
          i,
          0.5 + posAttr.getX(i) / (2 * coinRadius),
          0.5 - posAttr.getZ(i) / (2 * coinRadius),
        );
      } else if (ny < -0.5) {
        uvAttr.setXY(
          i,
          0.5 + posAttr.getX(i) / (2 * coinRadius),
          0.5 + posAttr.getZ(i) / (2 * coinRadius),
        );
      }
    }
    uvAttr.needsUpdate = true;

    const coreEdgeMat = new THREE.MeshStandardMaterial({
      color: 0xe6a92e,
      metalness: 0.96,
      roughness: 0.28,
      envMapIntensity: 1.3,
    });

    const headsMat = new THREE.MeshStandardMaterial({
      map: headsTex.map,
      bumpMap: headsTex.bumpMap,
      bumpScale: 0.075,
      roughnessMap: headsTex.roughnessMap,
      roughness: 1.0,
      metalnessMap: headsTex.metalnessMap,
      metalness: 1.0,
      envMapIntensity: 1.35,
    });

    const tailsMat = new THREE.MeshStandardMaterial({
      map: tailsTex.map,
      bumpMap: tailsTex.bumpMap,
      bumpScale: 0.075,
      roughnessMap: tailsTex.roughnessMap,
      roughness: 1.0,
      metalnessMap: tailsTex.metalnessMap,
      metalness: 1.0,
      emissive: new THREE.Color(0x2ee59d),
      emissiveMap: tailsTex.emissiveMap,
      emissiveIntensity: 0.58,
      envMapIntensity: 1.35,
    });

    const coreMesh = new THREE.Mesh(coreGeo, [coreEdgeMat, headsMat, tailsMat]);
    coreMesh.name = 'sovereignCoinCore';
    coinPivot.add(coreMesh);

    // Chamfered Raised Gold Bezel Collar (LatheGeometry) — true 3D minted rim step
    const collarProfile = [
      new THREE.Vector2(1.295, -0.094),
      new THREE.Vector2(1.308, -0.118),
      new THREE.Vector2(1.372, -0.118),
      new THREE.Vector2(1.425, -0.076),
      new THREE.Vector2(1.425, 0.076),
      new THREE.Vector2(1.372, 0.118),
      new THREE.Vector2(1.308, 0.118),
      new THREE.Vector2(1.295, 0.094),
    ];
    const collarGeo = new THREE.LatheGeometry(collarProfile, 72);
    const collarMat = new THREE.MeshPhysicalMaterial({
      color: 0xf5be49,
      metalness: 0.96,
      roughness: 0.18,
      clearcoat: 0.55,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.45,
    });
    const collarMesh = new THREE.Mesh(collarGeo, collarMat);
    collarMesh.name = 'chamferedGoldRim';
    coinPivot.add(collarMesh);

    // Milled / Reeded Outer Gold Edge Band
    const reededGeo = new THREE.CylinderGeometry(1.431, 1.431, 0.146, 96, 1, true);
    const reededMat = new THREE.MeshStandardMaterial({
      color: 0xf2b73f,
      metalness: 0.96,
      roughness: 0.95,
      roughnessMap: reededTex.roughnessMap,
      bumpMap: reededTex.bumpMap,
      bumpScale: 0.055,
      envMapIntensity: 1.4,
    });
    const reededMesh = new THREE.Mesh(reededGeo, reededMat);
    reededMesh.name = 'reededCoinEdge';
    coinPivot.add(reededMesh);

    // Dynamic Contact Shadow Plane beneath the Coin
    const shadowGeo = new THREE.PlaneGeometry(3.3, 3.3);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(0, -1.78, 0);
    scene.add(shadowPlane);

    // Architectural Hairline Pedestal Ring (shifts smoothly with outcome/face)
    const pedestalRingGeo = new THREE.RingGeometry(1.22, 1.27, 72);
    const pedestalRingMat = new THREE.MeshBasicMaterial({
      color: 0xf5b841,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pedestalRing = new THREE.Mesh(pedestalRingGeo, pedestalRingMat);
    pedestalRing.rotation.x = -Math.PI / 2;
    pedestalRing.position.set(0, -1.76, 0);
    scene.add(pedestalRing);

    // Pre-allocated color targets (zero per-frame allocations)
    const colorGold = new THREE.Color(0xf5b841);
    const colorMint = new THREE.Color(0x2ee59d);
    const colorCrimson = new THREE.Color(0xf2485b);
    const targetRingColor = new THREE.Color(0xf5b841);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      const aspect = w / h;
      camera.aspect = aspect;
      // Keep coin generously framed without horizontal or vertical clipping across viewports
      camera.position.z = aspect < 1.15 ? 7.9 / Math.max(0.7, aspect / 1.15) : 7.9;
      camera.updateProjectionMatrix();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const onPointerMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      animStateRef.current.pointerX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      animStateRef.current.pointerY = ((ev.clientY - rect.top) / rect.height) * 2 - 1;
    };
    const onPointerLeave = () => {
      animStateRef.current.pointerX = 0;
      animStateRef.current.pointerY = 0;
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
    const startClock = performance.now();
    let prevTime = startClock;

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      const elapsed = (now - startClock) / 1000;
      const reducedMotion = Boolean(reducedMotionQuery?.matches);
      const s = animStateRef.current;

      // Smooth pointer parallax tracking
      const pointerDamp = 1 - Math.exp(-dt * 7.5);
      s.smoothPointerX += (s.pointerX - s.smoothPointerX) * pointerDamp;
      s.smoothPointerY += (s.pointerY - s.smoothPointerY) * pointerDamp;

      let heightOffset = 0;
      let wobbleZ = 0;
      let wobbleY = 0;

      if (s.flipActive) {
        const rawT = (now - s.flipStartTime) / s.flipDuration;
        if (rawT >= 1) {
          s.flipActive = false;
          // Canonicalize angle cleanly to +PI/2 (heads) or -PI/2 (tails)
          s.currentRotX = targetAngleForFace(s.targetFace);
        } else {
          const t = Math.max(0, Math.min(1, rawT));
          // Physics-eased high-RPM deceleration
          const spinEase = 1 - Math.pow(1 - t, 2.75);
          s.currentRotX = s.startRotX + (s.endRotX - s.startRotX) * spinEase;

          if (!reducedMotion) {
            // Parabolic vertical toss + crisp landing cushion bounce in final 12%
            if (t < 0.88) {
              const arcT = t / 0.88;
              heightOffset = Math.sin(arcT * Math.PI) * 0.92;
            } else {
              const bounceT = (t - 0.88) / 0.12;
              heightOffset = Math.sin(bounceT * Math.PI) * 0.085;
            }
            // Subtle aerodynamic precession mid-air so rim light sweeps across the faces
            wobbleZ = Math.sin(t * Math.PI) * Math.sin(t * Math.PI * 3) * 0.22;
            wobbleY = Math.sin(t * Math.PI) * 0.28;
          }
        }
      } else {
        // Smooth settle when player toggles Heads / Tails preview between flips
        const desired = targetAngleForFace(s.targetFace);
        const diff = normalizeAngleDiff(desired, s.currentRotX);
        if (Math.abs(diff) > 0.0005) {
          s.currentRotX += diff * (1 - Math.exp(-dt * 11));
        } else {
          s.currentRotX = desired;
        }

        if (!reducedMotion) {
          heightOffset = Math.sin(elapsed * 1.65) * 0.065;
          wobbleY = s.smoothPointerX * 0.26 + Math.sin(elapsed * 0.9) * 0.05;
          wobbleZ = -s.smoothPointerX * 0.06;
        }
      }

      const pointerTiltX = !s.flipActive && !reducedMotion ? s.smoothPointerY * 0.16 : 0;

      coinPivot.position.y = baseY + heightOffset;
      coinPivot.rotation.set(s.currentRotX + pointerTiltX, wobbleY, wobbleZ);

      // Update contact shadow scale & opacity from toss elevation
      const liftNorm = Math.max(0, Math.min(1, heightOffset / 0.92));
      const shadowScale = 1 - liftNorm * 0.36;
      shadowPlane.scale.set(shadowScale, shadowScale, 1);
      shadowMat.opacity = 0.72 * (1 - liftNorm * 0.56);

      // Shift pedestal ring & rim light smoothly with game state
      if (s.flipping) {
        targetRingColor.copy(colorGold);
        cipherRim.intensity = 5.4;
      } else if (s.outcome === 'win') {
        targetRingColor.copy(colorMint);
        cipherRim.intensity = 6.2;
      } else if (s.outcome === 'loss') {
        targetRingColor.copy(colorCrimson);
        cipherRim.intensity = 3.2;
      } else {
        targetRingColor.copy(s.targetFace === 'tails' ? colorMint : colorGold);
        cipherRim.intensity = s.targetFace === 'tails' ? 5.6 : 4.2;
      }
      pedestalRingMat.color.lerp(targetRingColor, 1 - Math.exp(-dt * 6));
      pedestalRingMat.opacity = s.flipping ? 0.36 : 0.24 + Math.sin(elapsed * 2.1) * 0.04;

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      ro.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      coreGeo.dispose();
      collarGeo.dispose();
      reededGeo.dispose();
      shadowGeo.dispose();
      pedestalRingGeo.dispose();

      coreEdgeMat.dispose();
      headsMat.dispose();
      tailsMat.dispose();
      collarMat.dispose();
      reededMat.dispose();
      shadowMat.dispose();
      pedestalRingMat.dispose();

      headsTex.map.dispose();
      headsTex.bumpMap.dispose();
      headsTex.roughnessMap.dispose();
      headsTex.metalnessMap.dispose();

      tailsTex.map.dispose();
      tailsTex.bumpMap.dispose();
      tailsTex.roughnessMap.dispose();
      tailsTex.metalnessMap.dispose();
      tailsTex.emissiveMap?.dispose();

      reededTex.bumpMap.dispose();
      reededTex.roughnessMap.dispose();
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
      <div className={['flex items-center justify-center', className ?? ''].join(' ')}>
        <CoinStageFallback face={face} flipping={flipping} onCoinClick={onCoinClick} />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      role={onCoinClick ? 'button' : undefined}
      tabIndex={onCoinClick ? 0 : undefined}
      aria-label={`Interactive 3D Sovereign Z-Coin showing ${face}`}
      onClick={onCoinClick}
      onKeyDown={(e) => {
        if (onCoinClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onCoinClick();
        }
      }}
      className={[
        'relative select-none overflow-hidden',
        onCoinClick ? 'cursor-pointer' : '',
        className ?? '',
      ].join(' ')}
    />
  );
}

export default ThreeCoinStage;
