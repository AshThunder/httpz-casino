import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type TableCardSuit = 'spades' | 'hearts' | 'diamonds' | 'clubs';
export type TableCardRank =
  | 'A'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '10'
  | 'J'
  | 'Q'
  | 'K';

export interface TableCardItem {
  /** Stable unique ID across renders so deal-from-shoe & flip transitions track seamlessly */
  id: string;
  rank: TableCardRank;
  suit: TableCardSuit;
  /** True displays embossed HTTPZ FHE wax-seal card back; transitioning true -> false triggers 3D flip */
  hidden?: boolean;
  /** Highlights this card with elevation + subtle champagne-gold / win / loss rim */
  highlight?: boolean | 'gold' | 'win' | 'loss';
  /** Dims folded or non-contributing cards */
  dimmed?: boolean;
  /** Renders a subtle brass inlaid slot frame on the felt instead of a 3D card */
  placeholder?: boolean;
  /** Optional subtle caption inside placeholder slot */
  placeholderLabel?: string;
}

export interface TableCardRow {
  id: string;
  /** Concise row title e.g. "BANKER", "PLAYER", "DEALER", "COMMUNITY BOARD" */
  label: string;
  /** Optional live score or hand rank e.g. "8", "17", "21 · BLACKJACK", "FLUSH" */
  badge?: string;
  /** Optional secondary status tag e.g. "YOUR BET", "SEALED", "QUALIFIES (Q+)" */
  subBadge?: string;
  cards: TableCardItem[];
  /** Marks this row as the winning hand */
  winner?: boolean;
  /** Visual accent tone for the HUD label */
  tone?: 'neutral' | 'gold' | 'win' | 'loss' | 'blue';
  /** Optional slot count to preserve consistent horizontal spacing */
  slotCount?: number;
  /** Optional card scale override */
  cardScale?: number;
}

export interface ThreeCardTableStageProps {
  /** Declarative card zones rendered in real-time 3D on the baize tabletop */
  rows: TableCardRow[];
  /** Multi-game table geometry arrangement */
  layout?: 'rows' | 'split' | 'showcase';
  /** Inlaid brass felt graphic markings tailored to the table game */
  tableVariant?: 'baccarat' | 'blackjack' | 'three-card-poker' | 'holdem' | 'hilo';
  /** Active pot or table wager amount; renders physical 3D chip stacks when > 0 */
  potAmount?: number;
  /** Optional HUD label anchored beside the 3D chip stack */
  potLabel?: string;
  /** Optional subtle inscription printed along the baize arc */
  tableInscription?: string;
  /** Latest outcome state for subtle warm rim modulation */
  outcome?: 'win' | 'loss' | 'push' | null;
  /** Optional centered interactive or banner overlay inside the stage */
  centerOverlay?: ReactNode;
  /** Optional wrapper className */
  className?: string;
}

// Physical tabletop dimensions (world units)
const TABLE_W = 9.4;
const TABLE_D = 5.6;
const TABLE_CORNER_R = 1.45;
const RAIL_PAD = 0.42;

// Playing card physical dimensions (512:712 aspect ratio)
const BASE_CARD_W = 1.18;
const BASE_CARD_H = 1.64;
const CARD_THICKNESS = 0.022;
const CARD_HALF_T = CARD_THICKNESS / 2;
const CARD_CORNER_R = 0.075;

// Dealing shoe mouth world origin (top-right rail)
const SHOE_POS = new THREE.Vector3(3.85, 0.01, -2.02);
const SHOE_YAW = -0.54;
const SHOE_MOUTH = new THREE.Vector3(3.04, 0.24, -1.32);

const TWO_PI = Math.PI * 2;
const MAX_CHIPS = 24;

interface BaizeTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface WoodTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface CardBackTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface ChipMaterialSet {
  sideMat: THREE.MeshStandardMaterial;
  topMat: THREE.MeshStandardMaterial;
  textures: THREE.CanvasTexture[];
}

interface ComputedCardSlot {
  rowId: string;
  card: TableCardItem;
  x: number;
  y: number;
  z: number;
  scale: number;
  rowWinner: boolean;
}

interface ComputedRowAnchor {
  id: string;
  x: number;
  y: number;
  z: number;
  align: 'above' | 'below' | 'center';
}

interface CardActor {
  id: string;
  rank: TableCardRank;
  suit: TableCardSuit;
  hidden: boolean;
  highlight: TableCardItem['highlight'];
  rowWinner: boolean;
  dimmed: boolean;
  root: THREE.Group;
  flipGroup: THREE.Group;
  frontMesh: THREE.Mesh;
  frontMat: THREE.MeshPhysicalMaterial;
  rimMesh: THREE.Mesh;
  rimMat: THREE.MeshBasicMaterial;
  shadowMesh: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  // Animation state
  pos: THREE.Vector3;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  scale: number;
  targetScale: number;
  dealProgress: number;
  dealDelay: number;
  dealStartTime: number;
  flipAngle: number;
  flipStartAngle: number;
  flipTargetAngle: number;
  flipProgress: number;
  flipStartTime: number;
  highlightMix: number;
  dimMix: number;
  rimColor: THREE.Color;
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

function isRedSuit(suit: TableCardSuit): boolean {
  return suit === 'hearts' || suit === 'diamonds';
}

function suitSymbol(suit: TableCardSuit): string {
  switch (suit) {
    case 'spades':
      return '♠';
    case 'hearts':
      return '♥';
    case 'diamonds':
      return '♦';
    case 'clubs':
      return '♣';
  }
}

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.min(r, hw * 0.9, hh * 0.9);
  const s = new THREE.Shape();
  s.moveTo(-hw + cr, -hh);
  s.lineTo(hw - cr, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  s.lineTo(hw, hh - cr);
  s.quadraticCurveTo(hw, hh, hw - cr, hh);
  s.lineTo(-hw + cr, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  s.lineTo(-hw, -hh + cr);
  s.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return s;
}

function createRoundedRectPath(w: number, h: number, r: number): THREE.Path {
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.min(r, hw * 0.9, hh * 0.9);
  const p = new THREE.Path();
  p.moveTo(-hw + cr, -hh);
  p.lineTo(hw - cr, -hh);
  p.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  p.lineTo(hw, hh - cr);
  p.quadraticCurveTo(hw, hh, hw - cr, hh);
  p.lineTo(-hw + cr, hh);
  p.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  p.lineTo(-hw, -hh + cr);
  p.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return p;
}

function strokeRoundedRect2D(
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
  ctx.stroke();
}

function drawSuitPip(
  ctx: CanvasRenderingContext2D,
  suit: TableCardSuit,
  cx: number,
  cy: number,
  size: number,
  fill: string,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = fill;
  const s = size / 24;
  ctx.scale(s, s);
  ctx.translate(-12, -12);

  if (suit === 'diamonds') {
    ctx.beginPath();
    ctx.moveTo(12, 1.8);
    ctx.lineTo(20.6, 12);
    ctx.lineTo(12, 22.2);
    ctx.lineTo(3.4, 12);
    ctx.closePath();
    ctx.fill();
  } else if (suit === 'hearts') {
    ctx.beginPath();
    ctx.moveTo(12, 21.3);
    ctx.bezierCurveTo(11.4, 20.8, 3.2, 14.8, 3.2, 8.9);
    ctx.bezierCurveTo(3.2, 5.4, 5.8, 3.2, 8.7, 3.2);
    ctx.bezierCurveTo(10.5, 3.2, 11.5, 4.1, 12, 5.3);
    ctx.bezierCurveTo(12.5, 4.1, 13.5, 3.2, 15.3, 3.2);
    ctx.bezierCurveTo(18.2, 3.2, 20.8, 5.4, 20.8, 8.9);
    ctx.bezierCurveTo(20.8, 14.8, 12.6, 20.8, 12, 21.3);
    ctx.closePath();
    ctx.fill();
  } else if (suit === 'spades') {
    ctx.beginPath();
    ctx.moveTo(12, 1.9);
    ctx.bezierCurveTo(12, 1.9, 3.7, 8.9, 3.7, 13.7);
    ctx.bezierCurveTo(3.7, 16.6, 5.9, 18.6, 8.4, 18.6);
    ctx.bezierCurveTo(10.0, 18.6, 11.0, 17.9, 11.6, 16.9);
    ctx.bezierCurveTo(11.4, 18.9, 10.5, 20.6, 8.9, 21.8);
    ctx.lineTo(15.1, 21.8);
    ctx.bezierCurveTo(13.5, 20.6, 12.6, 18.9, 12.4, 16.9);
    ctx.bezierCurveTo(13.0, 17.9, 14.0, 18.6, 15.6, 18.6);
    ctx.bezierCurveTo(18.1, 18.6, 20.3, 16.6, 20.3, 13.7);
    ctx.bezierCurveTo(20.3, 8.9, 12, 1.9, 12, 1.9);
    ctx.closePath();
    ctx.fill();
  } else {
    // clubs
    ctx.beginPath();
    ctx.arc(12, 7.1, 4.2, 0, TWO_PI);
    ctx.arc(7.2, 13.3, 4.1, 0, TWO_PI);
    ctx.arc(16.8, 13.3, 4.1, 0, TWO_PI);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(10.6, 13.2);
    ctx.lineTo(13.4, 13.2);
    ctx.lineTo(15.3, 21.8);
    ctx.lineTo(8.7, 21.8);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** High-DPI (512x712) procedural warm-ivory linen playing card front face */
function buildCardFrontTexture(
  rank: TableCardRank,
  suit: TableCardSuit,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const W = 512;
  const H = 712;
  const [canvas, ctx] = createCanvas(W, H);

  // Matte warm-ivory casino linen stock (calibrated to avoid specular glare washout under studio lighting)
  const baseGrad = ctx.createLinearGradient(0, 0, W, H);
  baseGrad.addColorStop(0, '#EFEAD9');
  baseGrad.addColorStop(0.52, '#E7E0CC');
  baseGrad.addColorStop(1, '#DCD3BD');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  // Fine subtle cross-hatched linen paper grain
  ctx.fillStyle = 'rgba(110, 98, 76, 0.036)';
  for (let y = 0; y < H; y += 6) {
    ctx.fillRect(0, y, W, 1);
  }
  ctx.fillStyle = 'rgba(110, 98, 76, 0.028)';
  for (let x = 0; x < W; x += 6) {
    ctx.fillRect(x, 0, 1, H);
  }

  // Crisp subtle dark outer card rim + champagne-gold inner frame for clear separation on mobile
  ctx.strokeStyle = 'rgba(18, 21, 28, 0.22)';
  ctx.lineWidth = 4;
  strokeRoundedRect2D(ctx, 4, 4, W - 8, H - 8, 26);

  ctx.strokeStyle = 'rgba(180, 138, 48, 0.48)';
  ctx.lineWidth = 2.6;
  strokeRoundedRect2D(ctx, 20, 20, W - 40, H - 40, 22);

  ctx.strokeStyle = 'rgba(180, 138, 48, 0.18)';
  ctx.lineWidth = 1.2;
  strokeRoundedRect2D(ctx, 28, 28, W - 56, H - 56, 17);

  const ink = isRedSuit(suit) ? '#A8141A' : '#0B0E14';
  const isCourt = rank === 'J' || rank === 'Q' || rank === 'K';
  const isAce = rank === 'A';

  // Draw bold jumbo top-left & mirrored bottom-right indices for unmistakable mobile & 3/4 readability
  const drawCornerIndex = () => {
    ctx.save();
    ctx.fillStyle = ink;
    const fontSize = rank === '10' ? 86 : 96;
    ctx.font = `800 ${fontSize}px "Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(rank, 78, 32);
    drawSuitPip(ctx, suit, 78, 156, 60, ink);
    ctx.restore();
  };

  drawCornerIndex();
  ctx.save();
  ctx.translate(W, H);
  ctx.rotate(Math.PI);
  drawCornerIndex();
  ctx.restore();

  // Centerpiece artwork
  const cx = W / 2;
  const cy = H / 2;

  if (isAce) {
    // Grand Swiss-Luxury Ace Compass Rosette
    ctx.save();
    const halo = ctx.createRadialGradient(cx, cy, 18, cx, cy, 165);
    halo.addColorStop(0, 'rgba(230, 178, 60, 0.14)');
    halo.addColorStop(0.65, 'rgba(230, 178, 60, 0.04)');
    halo.addColorStop(1, 'rgba(230, 178, 60, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, 165, 0, TWO_PI);
    ctx.fill();

    ctx.strokeStyle = 'rgba(194, 152, 60, 0.55)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx, cy, 134, 0, TWO_PI);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(194, 152, 60, 0.28)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, 146, 0, TWO_PI);
    ctx.stroke();

    // Fine 8-point cardinal brass ticks
    for (let i = 0; i < 8; i += 1) {
      const a = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 124, cy + Math.sin(a) * 124);
      ctx.lineTo(cx + Math.cos(a) * 154, cy + Math.sin(a) * 154);
      ctx.strokeStyle = 'rgba(194, 152, 60, 0.48)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    drawSuitPip(ctx, suit, cx, cy, 198, ink);
    ctx.restore();
  } else if (isCourt) {
    // Geometric Monte Carlo Court Medallion (J / Q / K)
    ctx.save();
    ctx.strokeStyle = 'rgba(194, 152, 60, 0.52)';
    ctx.lineWidth = 2.4;
    strokeRoundedRect2D(ctx, cx - 122, cy - 178, 244, 356, 16);

    // Subtle ivory-champagne court plate fill
    const plateGrad = ctx.createLinearGradient(cx - 122, cy - 178, cx + 122, cy + 178);
    plateGrad.addColorStop(0, 'rgba(230, 178, 60, 0.13)');
    plateGrad.addColorStop(0.5, 'rgba(230, 178, 60, 0.03)');
    plateGrad.addColorStop(1, 'rgba(230, 178, 60, 0.14)');
    ctx.fillStyle = plateGrad;
    ctx.fillRect(cx - 118, cy - 174, 236, 348);

    // Geometric faceted diamond emblem inside court frame
    ctx.beginPath();
    ctx.moveTo(cx, cy - 134);
    ctx.lineTo(cx + 92, cy);
    ctx.lineTo(cx, cy + 134);
    ctx.lineTo(cx - 92, cy);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(194, 152, 60, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Stylized architectural crown motif at top and bottom of court frame
    const drawCrown = (yPos: number, flip: boolean) => {
      ctx.save();
      ctx.translate(cx, yPos);
      if (flip) ctx.rotate(Math.PI);
      ctx.fillStyle = '#C4942F';
      ctx.beginPath();
      ctx.moveTo(-36, 16);
      ctx.lineTo(-42, -10);
      ctx.lineTo(-18, 2);
      ctx.lineTo(0, -18);
      ctx.lineTo(18, 2);
      ctx.lineTo(42, -10);
      ctx.lineTo(36, 16);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    drawCrown(cy - 120, false);
    drawCrown(cy + 120, true);

    // Bold center court rank monogram + twin flanking pips
    ctx.fillStyle = ink;
    ctx.font = '700 132px "Space Grotesk", "Plus Jakarta Sans", ui-sans-serif, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(rank, cx, cy + 4);

    drawSuitPip(ctx, suit, cx - 72, cy - 112, 42, ink);
    drawSuitPip(ctx, suit, cx + 72, cy + 112, 42, ink);
    ctx.restore();
  } else {
    // Number Cards (2..10): Oversized high-legibility salon centerpiece + subtle architectural frame
    ctx.save();
    ctx.strokeStyle = 'rgba(194, 152, 60, 0.34)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 118, 0, TWO_PI);
    ctx.stroke();

    ctx.fillStyle = 'rgba(18, 21, 28, 0.025)';
    ctx.beginPath();
    ctx.arc(cx, cy, 112, 0, TWO_PI);
    ctx.fill();

    // Crisp large center suit pip
    drawSuitPip(ctx, suit, cx, cy, 162, ink);

    // Subtle accent top & bottom micro-pips on inner vertical axis
    drawSuitPip(ctx, suit, cx, cy - 178, 42, ink);
    ctx.save();
    ctx.translate(cx, cy + 178);
    ctx.rotate(Math.PI);
    drawSuitPip(ctx, suit, 0, 0, 42, ink);
    ctx.restore();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** Shared fine linen paper weave bump map for card fronts */
function buildLinenBumpTexture(): THREE.CanvasTexture {
  const S = 128;
  const [canvas, ctx] = createCanvas(S, S);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 2) {
    for (let x = 0; x < S; x += 2) {
      const v = (x + y) % 4 === 0 ? 142 : 114;
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 2, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 8);
  return tex;
}

/** High-DPI (512x712) embossed obsidian + gold guilloché HTTPZ FHE wax-seal card back */
function buildCardBackTextures(maxAnisotropy: number): CardBackTextureSet {
  const W = 512;
  const H = 712;
  const [cCan, cCtx] = createCanvas(W, H);
  const [bCan, bCtx] = createCanvas(W, H);
  const [rCan, rCtx] = createCanvas(W, H);

  // Outer ivory deck border framing obsidian card back
  cCtx.fillStyle = '#ECE6D8';
  cCtx.fillRect(0, 0, W, H);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#B8B8B8';
  rCtx.fillRect(0, 0, W, H);

  // Inner deep obsidian panel
  const pad = 22;
  const obsGrad = cCtx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, H * 0.62);
  obsGrad.addColorStop(0, '#1B202E');
  obsGrad.addColorStop(0.55, '#12151E');
  obsGrad.addColorStop(1, '#0B0D14');
  cCtx.fillStyle = obsGrad;
  cCtx.fillRect(pad, pad, W - pad * 2, H - pad * 2);

  rCtx.fillStyle = '#A0A0A0';
  rCtx.fillRect(pad, pad, W - pad * 2, H - pad * 2);

  // Geometric gold guilloché diamond lattice clipped to inner frame
  cCtx.save();
  bCtx.save();
  rCtx.save();
  for (const ctx of [cCtx, bCtx, rCtx]) {
    ctx.beginPath();
    ctx.rect(pad + 14, pad + 14, W - (pad + 14) * 2, H - (pad + 14) * 2);
    ctx.clip();
  }

  const step = 28;
  for (let y = pad; y < H - pad + step; y += step) {
    for (let x = pad; x < W - pad + step; x += step) {
      for (const [ctx, stroke, lw] of [
        [cCtx, 'rgba(230, 178, 60, 0.25)', 1.25],
        [bCtx, '#C2C2C2', 1.4],
        [rCtx, '#525252', 1.4],
      ] as const) {
        ctx.beginPath();
        ctx.moveTo(x, y - step / 2);
        ctx.lineTo(x + step / 2, y);
        ctx.lineTo(x, y + step / 2);
        ctx.lineTo(x - step / 2, y);
        ctx.closePath();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
    }
  }

  // Fine elliptical guilloché rosette waves centered around wax seal
  const cx = W / 2;
  const cy = H / 2;
  for (let i = 0; i < 12; i += 1) {
    const a = (i * Math.PI) / 12;
    for (const [ctx, stroke, lw] of [
      [cCtx, 'rgba(230, 178, 60, 0.16)', 1.2],
      [bCtx, '#B4B4B4', 1.2],
      [rCtx, '#5A5A5A', 1.2],
    ] as const) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.ellipse(0, 0, 154, 62, 0, 0, TWO_PI);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
      ctx.restore();
    }
  }
  cCtx.restore();
  bCtx.restore();
  rCtx.restore();

  // Double metallic gold perimeter frames
  for (const [inset, lw] of [
    [32, 3.6],
    [44, 1.5],
  ] as const) {
    for (const [ctx, stroke] of [
      [cCtx, '#E6B23C'],
      [bCtx, '#F0F0F0'],
      [rCtx, '#323232'],
    ] as const) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      strokeRoundedRect2D(ctx, inset, inset, W - inset * 2, H - inset * 2, 16);
    }
  }

  // Central Embossed HTTPZ FHE Wax-Seal Medallion
  const sealR = 92;
  // Dark recessed backing disc
  cCtx.fillStyle = '#0D1017';
  cCtx.beginPath();
  cCtx.arc(cx, cy, sealR + 10, 0, TWO_PI);
  cCtx.fill();

  // Scalloped metallic gold wax-seal outer bezel
  const sealGrad = cCtx.createLinearGradient(cx - sealR, cy - sealR, cx + sealR, cy + sealR);
  sealGrad.addColorStop(0, '#F5CE6B');
  sealGrad.addColorStop(0.45, '#E6B23C');
  sealGrad.addColorStop(1, '#9E7320');

  for (const [ctx, fill] of [
    [cCtx, sealGrad],
    [bCtx, '#F4F4F4'],
    [rCtx, '#303030'],
  ] as const) {
    ctx.beginPath();
    const teeth = 24;
    for (let i = 0; i <= teeth * 2; i += 1) {
      const ang = (i * Math.PI) / teeth;
      const rr = i % 2 === 0 ? sealR : sealR - 7;
      const px = cx + Math.cos(ang) * rr;
      const py = cy + Math.sin(ang) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  // Inner obsidian core of seal
  cCtx.fillStyle = '#12151E';
  cCtx.beginPath();
  cCtx.arc(cx, cy, sealR - 18, 0, TWO_PI);
  cCtx.fill();
  bCtx.fillStyle = '#555555';
  bCtx.beginPath();
  bCtx.arc(cx, cy, sealR - 18, 0, TWO_PI);
  bCtx.fill();
  rCtx.fillStyle = '#7A7A7A';
  rCtx.beginPath();
  rCtx.arc(cx, cy, sealR - 18, 0, TWO_PI);
  rCtx.fill();

  // Inner gold ring
  for (const [ctx, stroke] of [
    [cCtx, '#E6B23C'],
    [bCtx, '#FFFFFF'],
    [rCtx, '#282828'],
  ] as const) {
    ctx.beginPath();
    ctx.arc(cx, cy, sealR - 23, 0, TWO_PI);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2.6;
    ctx.stroke();
  }

  // Embossed Gold Cipher Padlock Emblem at center
  for (const [ctx, fill, stroke] of [
    [cCtx, '#E6B23C', '#E6B23C'],
    [bCtx, '#FFFFFF', '#FFFFFF'],
    [rCtx, '#242424', '#242424'],
  ] as const) {
    ctx.save();
    ctx.translate(cx, cy - 2);
    // Shackle arch
    ctx.beginPath();
    ctx.arc(0, -14, 17, Math.PI, 0);
    ctx.lineTo(17, 2);
    ctx.moveTo(-17, -14);
    ctx.lineTo(-17, 2);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Lock body
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(-27, 0, 54, 40, 8);
    ctx.fill();

    // Keyhole cutout
    if (ctx === cCtx) {
      ctx.fillStyle = '#12151E';
      ctx.beginPath();
      ctx.arc(0, 16, 6, 0, TWO_PI);
      ctx.fill();
      ctx.fillRect(-3, 18, 6, 12);
    }
    ctx.restore();
  }

  // Micro-engraved HTTPZ · FHE seal markings top & bottom
  for (const [ctx, fill] of [
    [cCtx, 'rgba(230, 178, 60, 0.85)'],
    [bCtx, '#E2E2E2'],
    [rCtx, '#363636'],
  ] as const) {
    ctx.save();
    ctx.fillStyle = fill;
    ctx.font = '700 22px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HTTPZ', cx, 98);
    ctx.fillText('FHE · ACL', cx, H - 98);
    ctx.restore();
  }

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

/** Procedural deep emerald-slate worsted wool baize with subtle brass inlaid arcs */
function buildBaizeTextures(
  variant: NonNullable<ThreeCardTableStageProps['tableVariant']>,
  inscription: string | undefined,
  maxAnisotropy: number,
): BaizeTextureSet {
  const W = 1024;
  const H = 640;
  const [cCan, cCtx] = createCanvas(W, H);
  const [bCan, bCtx] = createCanvas(W, H);
  const [rCan, rCtx] = createCanvas(W, H);

  // Rich Monte Carlo emerald-slate baize studio pool gradient
  const grad = cCtx.createRadialGradient(W * 0.5, H * 0.44, 48, W * 0.5, H * 0.5, W * 0.58);
  grad.addColorStop(0, '#174234');
  grad.addColorStop(0.45, '#13372C');
  grad.addColorStop(0.78, '#0E2A22');
  grad.addColorStop(1, '#091B16');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, W, H);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#E6E6E6'; // Plush matte wool (~0.90 roughness)
  rCtx.fillRect(0, 0, W, H);

  // Fine diagonal worsted-wool felt weave texture
  cCtx.strokeStyle = 'rgba(255, 255, 255, 0.018)';
  cCtx.lineWidth = 1;
  for (let i = -H; i < W + H; i += 6) {
    cCtx.beginPath();
    cCtx.moveTo(i, 0);
    cCtx.lineTo(i + H * 0.45, H);
    cCtx.stroke();
  }
  // Subtle micro-stipple wool fibers
  let seed = 4219;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 6500; i += 1) {
    const x = nextRand() * W;
    const y = nextRand() * H;
    const light = nextRand() > 0.5;
    cCtx.fillStyle = light ? 'rgba(180, 230, 210, 0.025)' : 'rgba(0, 0, 0, 0.045)';
    cCtx.fillRect(x, y, 2, 2);
    bCtx.fillStyle = light ? 'rgba(220, 220, 220, 0.25)' : 'rgba(40, 40, 40, 0.25)';
    bCtx.fillRect(x, y, 2, 2);
  }

  // Outer brass inlaid perimeter double-hairline following stadium shape
  const drawGoldStroke = (
    drawPath: (ctx: CanvasRenderingContext2D) => void,
    alpha: number,
    lw: number,
    dashed = false,
  ) => {
    for (const [ctx, style, extraLw] of [
      [cCtx, `rgba(230, 178, 60, ${alpha})`, lw],
      [bCtx, `rgba(235, 235, 235, ${Math.min(0.65, alpha * 1.4)})`, lw],
      [rCtx, `rgba(90, 90, 90, ${Math.min(0.8, alpha * 1.8)})`, lw],
    ] as const) {
      ctx.save();
      if (dashed) ctx.setLineDash([8, 8]);
      ctx.strokeStyle = style;
      ctx.lineWidth = extraLw;
      drawPath(ctx);
      ctx.stroke();
      ctx.restore();
    }
  };

  drawGoldStroke((ctx) => {
    strokeRoundedRect2D(ctx, 42, 36, W - 84, H - 72, 132);
  }, 0.28, 2.2);

  drawGoldStroke((ctx) => {
    strokeRoundedRect2D(ctx, 54, 48, W - 108, H - 96, 122);
  }, 0.13, 1.2, true);

  // Subtle geometric salon watermark crest at table center
  cCtx.save();
  cCtx.translate(W / 2, H / 2);
  cCtx.strokeStyle = 'rgba(230, 178, 60, 0.09)';
  cCtx.lineWidth = 1.6;
  cCtx.beginPath();
  cCtx.arc(0, 0, 92, 0, TWO_PI);
  cCtx.stroke();
  cCtx.beginPath();
  cCtx.moveTo(0, -64);
  cCtx.lineTo(64, 0);
  cCtx.lineTo(0, 64);
  cCtx.lineTo(-64, 0);
  cCtx.closePath();
  cCtx.stroke();
  cCtx.restore();

  // Game-tailored architectural brass inlays
  if (variant === 'baccarat') {
    // Symmetrical Punto Banco divider + left/right salon frames
    drawGoldStroke((ctx) => {
      ctx.beginPath();
      ctx.moveTo(W / 2, 108);
      ctx.lineTo(W / 2, H - 150);
    }, 0.22, 1.8);

    drawGoldStroke((ctx) => {
      strokeRoundedRect2D(ctx, 96, 170, 368, 260, 22);
      strokeRoundedRect2D(ctx, W - 96 - 368, 170, 368, 260, 22);
    }, 0.19, 1.6);

    // Center chip medallion
    drawGoldStroke((ctx) => {
      ctx.beginPath();
      ctx.arc(W / 2, H - 108, 42, 0, TWO_PI);
    }, 0.24, 1.8);
  } else if (variant === 'blackjack') {
    // Classic sweeping Monte Carlo dealer arc
    drawGoldStroke((ctx) => {
      ctx.beginPath();
      ctx.moveTo(116, 198);
      ctx.quadraticCurveTo(W / 2, 425, W - 116, 198);
    }, 0.28, 2.2);

    drawGoldStroke((ctx) => {
      ctx.beginPath();
      ctx.moveTo(148, 212);
      ctx.quadraticCurveTo(W / 2, 404, W - 148, 212);
    }, 0.14, 1.2, true);
  } else if (variant === 'three-card-poker') {
    // Center betting diamond + horizontal salon rule divider
    drawGoldStroke((ctx) => {
      ctx.beginPath();
      ctx.moveTo(170, H / 2);
      ctx.lineTo(W - 170, H / 2);
    }, 0.18, 1.4);

    drawGoldStroke((ctx) => {
      ctx.beginPath();
      ctx.moveTo(W / 2, H / 2 - 42);
      ctx.lineTo(W / 2 + 56, H / 2);
      ctx.lineTo(W / 2, H / 2 + 42);
      ctx.lineTo(W / 2 - 56, H / 2);
      ctx.closePath();
    }, 0.26, 1.8);
  } else if (variant === 'holdem') {
    // Inner heads-up poker betting line oval
    drawGoldStroke((ctx) => {
      strokeRoundedRect2D(ctx, 118, 96, W - 236, H - 192, 118);
    }, 0.22, 1.8);
  } else if (variant === 'hilo') {
    // Upper trail hairline + twin showcase pedestal rings
    drawGoldStroke((ctx) => {
      ctx.beginPath();
      ctx.moveTo(160, 235);
      ctx.lineTo(W - 220, 235);
    }, 0.16, 1.4, true);

    drawGoldStroke((ctx) => {
      strokeRoundedRect2D(ctx, 250, 268, 184, 246, 18);
      strokeRoundedRect2D(ctx, W - 250 - 184, 268, 184, 246, 18);
    }, 0.22, 1.6);
  }

  // Subtle gold silkscreen table inscription
  const labelText =
    inscription ??
    (variant === 'blackjack'
      ? 'BLACKJACK PAYS 3 TO 2  ·  DEALER STANDS ON ALL 17S'
      : variant === 'baccarat'
        ? 'SALON PRIVÉ  ·  PUNTO BANCO  ·  FHE SEALED SHOE'
        : variant === 'three-card-poker'
          ? 'DEALER QUALIFIES WITH QUEEN HIGH  ·  PAIR PLUS UP TO 40:1'
          : variant === 'holdem'
            ? 'NO-LIMIT HEADS-UP  ·  ACL PRIVATE HOLE CARDS'
            : 'ACE LOW TO KING HIGH  ·  SEALED EUINT8 DECK');

  cCtx.save();
  cCtx.fillStyle = 'rgba(230, 178, 60, 0.34)';
  cCtx.font = '600 17px "Space Grotesk", ui-sans-serif, sans-serif';
  cCtx.textAlign = 'center';
  cCtx.textBaseline = 'middle';
  const textY = variant === 'holdem' ? H - 68 : variant === 'hilo' ? H - 58 : H / 2 + 4;
  if (variant !== 'holdem' && variant !== 'hilo') {
    // Keep clean subtle placement in center ribbon
    cCtx.fillText(labelText, W / 2, textY);
  } else {
    cCtx.fillText(labelText, W / 2, textY);
  }
  cCtx.restore();

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

/** Procedural turned walnut / dark mahogany rail grain */
function buildMahoganyRailTextures(maxAnisotropy: number): WoodTextureSet {
  const W = 512;
  const H = 512;
  const [cCan, cCtx] = createCanvas(W, H);
  const [bCan, bCtx] = createCanvas(W, H);
  const [rCan, rCtx] = createCanvas(W, H);

  const grad = cCtx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#1B110D');
  grad.addColorStop(0.28, '#2B1B14');
  grad.addColorStop(0.55, '#22140F');
  grad.addColorStop(0.8, '#331F16');
  grad.addColorStop(1, '#170E0B');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, W, H);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#3C3C3C';
  rCtx.fillRect(0, 0, W, H);

  for (let y = 0; y < H; y += 2) {
    const wave =
      Math.sin(y * 0.08) * 0.5 + Math.sin(y * 0.21 + 1.2) * 0.3 + Math.cos(y * 0.48) * 0.2;
    const warmAlpha = Math.max(0, wave) * 0.18;
    const darkAlpha = Math.max(0, -wave) * 0.24;
    if (warmAlpha > 0.01) {
      cCtx.fillStyle = `rgba(128, 66, 38, ${warmAlpha.toFixed(3)})`;
      cCtx.fillRect(0, y, W, 2);
      bCtx.fillStyle = `rgba(255, 255, 255, ${(warmAlpha * 0.25).toFixed(3)})`;
      bCtx.fillRect(0, y, W, 2);
    } else if (darkAlpha > 0.01) {
      cCtx.fillStyle = `rgba(8, 4, 4, ${darkAlpha.toFixed(3)})`;
      cCtx.fillRect(0, y, W, 2);
      bCtx.fillStyle = `rgba(0, 0, 0, ${(darkAlpha * 0.22).toFixed(3)})`;
      bCtx.fillRect(0, y, W, 2);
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

/** Procedural banded casino chip textures (side edge stripes + engraved top crest) */
function buildChipMaterialSet(
  bodyHex: string,
  stripeHex: string,
  accentHex: string,
  label: string,
  maxAnisotropy: number,
): ChipMaterialSet {
  // Side banded stripe strip
  const [sCan, sCtx] = createCanvas(256, 32);
  sCtx.fillStyle = bodyHex;
  sCtx.fillRect(0, 0, 256, 32);
  const bands = 6;
  for (let i = 0; i < bands; i += 1) {
    const x = (i / bands) * 256;
    sCtx.fillStyle = stripeHex;
    sCtx.fillRect(x + 4, 0, 14, 32);
    sCtx.fillStyle = accentHex;
    sCtx.fillRect(x + 8, 0, 6, 32);
  }
  const sideTex = new THREE.CanvasTexture(sCan);
  sideTex.colorSpace = THREE.SRGBColorSpace;
  sideTex.wrapS = THREE.RepeatWrapping;
  sideTex.anisotropy = maxAnisotropy;

  // Top face circular medallion
  const S = 256;
  const H = S / 2;
  const [tCan, tCtx] = createCanvas(S, S);
  tCtx.fillStyle = bodyHex;
  tCtx.fillRect(0, 0, S, S);

  // Outer edge notches matching side stripes
  for (let i = 0; i < bands; i += 1) {
    const a = (i / bands) * TWO_PI;
    tCtx.save();
    tCtx.translate(H, H);
    tCtx.rotate(a);
    tCtx.fillStyle = stripeHex;
    tCtx.fillRect(-10, -H, 20, 30);
    tCtx.fillStyle = accentHex;
    tCtx.fillRect(-4, -H, 8, 30);
    tCtx.restore();
  }

  // Inner metallic ring & recessed center inlay
  tCtx.beginPath();
  tCtx.arc(H, H, 76, 0, TWO_PI);
  tCtx.fillStyle = accentHex;
  tCtx.fill();

  tCtx.beginPath();
  tCtx.arc(H, H, 68, 0, TWO_PI);
  tCtx.fillStyle = bodyHex;
  tCtx.fill();

  tCtx.beginPath();
  tCtx.arc(H, H, 58, 0, TWO_PI);
  tCtx.strokeStyle = stripeHex;
  tCtx.lineWidth = 3;
  tCtx.setLineDash([7, 5]);
  tCtx.stroke();
  tCtx.setLineDash([]);

  tCtx.fillStyle = stripeHex;
  tCtx.font = '700 32px "IBM Plex Mono", ui-monospace, monospace';
  tCtx.textAlign = 'center';
  tCtx.textBaseline = 'middle';
  tCtx.fillText(label, H, H + 1);

  const topTex = new THREE.CanvasTexture(tCan);
  topTex.colorSpace = THREE.SRGBColorSpace;
  topTex.anisotropy = maxAnisotropy;

  const sideMat = new THREE.MeshStandardMaterial({
    map: sideTex,
    roughness: 0.36,
    metalness: 0.14,
    envMapIntensity: 1.0,
  });
  const topMat = new THREE.MeshStandardMaterial({
    map: topTex,
    roughness: 0.32,
    metalness: 0.22,
    envMapIntensity: 1.15,
  });

  return { sideMat, topMat, textures: [sideTex, topTex] };
}

/** Stacked deck edge striations for the cards sitting inside the dealing shoe */
function buildDeckStackSideTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(128, 128);
  ctx.fillStyle = '#EFECE2';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(20, 24, 34, 0.26)' : 'rgba(255, 255, 255, 0.35)';
    ctx.fillRect(0, y, 128, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Soft rounded contact shadow texture for cards and table grounding */
function buildSoftShadowTexture(): THREE.CanvasTexture {
  const S = 256;
  const [canvas, ctx] = createCanvas(S, S);
  const grad = ctx.createRadialGradient(S / 2, S / 2, S * 0.1, S / 2, S / 2, S * 0.5);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.58, 'rgba(0, 0, 0, 0.36)');
  grad.addColorStop(0.84, 'rgba(0, 0, 0, 0.10)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Subtle brass corner-bracket placeholder decal texture for empty card slots */
function buildPlaceholderSlotTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 356;
  const [canvas, ctx] = createCanvas(W, H);
  ctx.clearRect(0, 0, W, H);

  // Faint recessed baize fill
  ctx.fillStyle = 'rgba(6, 16, 13, 0.26)';
  ctx.beginPath();
  ctx.roundRect(10, 10, W - 20, H - 20, 18);
  ctx.fill();

  // Dashed gold outline
  ctx.strokeStyle = 'rgba(230, 178, 60, 0.38)';
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 10]);
  strokeRoundedRect2D(ctx, 12, 12, W - 24, H - 24, 16);
  ctx.setLineDash([]);

  // Crisp gold corner L-brackets
  ctx.strokeStyle = 'rgba(230, 178, 60, 0.72)';
  ctx.lineWidth = 4;
  const b = 28;
  const m = 18;
  const corners: [number, number, number, number][] = [
    [m, m, 1, 1],
    [W - m, m, -1, 1],
    [m, H - m, 1, -1],
    [W - m, H - m, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * b, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * b);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Deterministic world layout solver mapping declarative rows into exact 3D slots + HUD anchors */
function computeTableLayout(
  rows: TableCardRow[],
  layout: NonNullable<ThreeCardTableStageProps['layout']>,
): {
  slots: ComputedCardSlot[];
  rowAnchors: ComputedRowAnchor[];
  chipOrigin: THREE.Vector3;
} {
  const slots: ComputedCardSlot[] = [];
  const rowAnchors: ComputedRowAnchor[] = [];

  if (layout === 'split') {
    // Side-by-side Monte Carlo Baccarat zones: Row 0 Left, Row 1 Right
    const leftRow = rows[0];
    const rightRow = rows[1];
    const zones: Array<{ row: TableCardRow | undefined; cx: number }> = [
      { row: leftRow, cx: -2.04 },
      { row: rightRow, cx: 2.04 },
    ];

    for (const { row, cx } of zones) {
      if (!row) continue;
      const scale = row.cardScale ?? 0.9;
      const count = Math.max(row.cards.length, row.slotCount ?? row.cards.length);
      const stepX = count <= 3 ? 1.18 * scale : Math.max(0.72, (3.2 / Math.max(1, count - 1)));
      const startX = cx - ((count - 1) * stepX) / 2;
      const z = 0.08;

      row.cards.forEach((card, idx) => {
        slots.push({
          rowId: row.id,
          card,
          x: startX + idx * stepX,
          y: CARD_HALF_T + 0.004 + idx * 0.003,
          z,
          scale,
          rowWinner: Boolean(row.winner),
        });
      });

      rowAnchors.push({
        id: row.id,
        x: cx,
        y: 0.08,
        z: z - BASE_CARD_H * scale * 0.5 - 0.54,
        align: 'above',
      });
    }

    return { slots, rowAnchors, chipOrigin: new THREE.Vector3(0, 0.002, 1.72) };
  }

  if (layout === 'showcase') {
    // Hi-Lo Showcase: Row 0 Left Hero, Row 1 Right Hero, Optional Row 2 Upper Trail
    const heroLeft = rows[0];
    const heroRight = rows[1];
    const trailRow = rows[2];

    if (heroLeft) {
      const scale = heroLeft.cardScale ?? 1.14;
      const cx = -1.78;
      const z = 0.52;
      heroLeft.cards.forEach((card, idx) => {
        slots.push({
          rowId: heroLeft.id,
          card,
          x: cx + idx * 0.14,
          y: CARD_HALF_T + 0.004 + idx * 0.004,
          z,
          scale,
          rowWinner: Boolean(heroLeft.winner),
        });
      });
      rowAnchors.push({
        id: heroLeft.id,
        x: cx,
        y: 0.08,
        z: z + BASE_CARD_H * scale * 0.5 + 0.34,
        align: 'below',
      });
    }

    if (heroRight) {
      const scale = heroRight.cardScale ?? 1.14;
      const cx = 1.78;
      const z = 0.52;
      heroRight.cards.forEach((card, idx) => {
        slots.push({
          rowId: heroRight.id,
          card,
          x: cx + idx * 0.14,
          y: CARD_HALF_T + 0.004 + idx * 0.004,
          z,
          scale,
          rowWinner: Boolean(heroRight.winner),
        });
      });
      rowAnchors.push({
        id: heroRight.id,
        x: cx,
        y: 0.08,
        z: z + BASE_CARD_H * scale * 0.5 + 0.34,
        align: 'below',
      });
    }

    if (trailRow) {
      const scale = trailRow.cardScale ?? 0.56;
      const visibleTrail = trailRow.cards.slice(-7);
      const count = Math.max(visibleTrail.length, 1);
      const stepX = Math.min(0.84, 4.6 / Math.max(1, count));
      const cx = -0.42;
      const z = -1.52;
      const startX = cx - ((visibleTrail.length - 1) * stepX) / 2;
      visibleTrail.forEach((card, idx) => {
        slots.push({
          rowId: trailRow.id,
          card,
          x: startX + idx * stepX,
          y: CARD_HALF_T + 0.004 + idx * 0.003,
          z,
          scale,
          rowWinner: Boolean(trailRow.winner),
        });
      });
      rowAnchors.push({
        id: trailRow.id,
        x: cx,
        y: 0.08,
        z: z - BASE_CARD_H * scale * 0.5 - 0.26,
        align: 'above',
      });
    }

    return { slots, rowAnchors, chipOrigin: new THREE.Vector3(-3.55, 0.002, 0.72) };
  }

  // Default 'rows' layout (1, 2, or 3 stacked rows: Blackjack, 3-Card Poker, Texas Hold'em)
  const rowCount = rows.length;
  const rowSpecs =
    rowCount >= 3
      ? [
          { z: -2.02, scale: 0.64, anchorOffset: -0.76, align: 'above' as const },
          { z: 0.16, scale: 0.72, anchorOffset: -0.88, align: 'above' as const },
          { z: 1.92, scale: 0.74, anchorOffset: 0.78, align: 'below' as const },
        ]
      : rowCount === 2
        ? [
            { z: -0.96, scale: 0.94, anchorOffset: -1.04, align: 'above' as const },
            { z: 1.04, scale: 0.96, anchorOffset: 0.98, align: 'below' as const },
          ]
        : [{ z: 0.05, scale: 1.14, anchorOffset: 1.16, align: 'below' as const }];

  rows.forEach((row, rIdx) => {
    const spec = rowSpecs[Math.min(rIdx, rowSpecs.length - 1)];
    const scale = row.cardScale ?? spec.scale;
    const count = Math.max(row.cards.length, row.slotCount ?? row.cards.length);
    const maxSpan = rowCount >= 3 ? 5.25 : 5.1;
    const idealStep = BASE_CARD_W * scale * 1.14;
    const stepX =
      count <= 1 ? 0 : Math.min(idealStep, (maxSpan - BASE_CARD_W * scale) / (count - 1));
    const cx = rowCount >= 3 && rIdx === 1 ? 0.05 : -0.1;
    const startX = cx - ((count - 1) * stepX) / 2;

    row.cards.forEach((card, idx) => {
      slots.push({
        rowId: row.id,
        card,
        x: startX + idx * stepX,
        y: CARD_HALF_T + 0.004 + idx * 0.004,
        z: spec.z,
        scale,
        rowWinner: Boolean(row.winner),
      });
    });

    rowAnchors.push({
      id: row.id,
      x: cx,
      y: 0.08,
      z: spec.z + spec.anchorOffset,
      align: spec.align,
    });
  });

  const chipOrigin =
    rowCount >= 3
      ? new THREE.Vector3(-3.55, 0.002, -0.02)
      : new THREE.Vector3(-3.55, 0.002, 0.06);

  return { slots, rowAnchors, chipOrigin };
}

/** Graceful 2D luxury fallback when WebGL context is unavailable */
function CardTableFallback({
  rows,
  layout,
  potAmount,
  potLabel,
  centerOverlay,
}: {
  rows: TableCardRow[];
  layout: NonNullable<ThreeCardTableStageProps['layout']>;
  potAmount: number;
  potLabel?: string;
  centerOverlay?: ReactNode;
}) {
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-between overflow-hidden rounded-2xl border border-[#E6B23C]/20 bg-[#0F2D24] px-4 py-4">
      <div
        className={[
          'flex min-h-0 flex-1 w-full items-center justify-center gap-4',
          layout === 'split' ? 'flex-row' : 'flex-col',
        ].join(' ')}
      >
        {rows.map((row) => (
          <div key={row.id} className="flex flex-col items-center gap-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#8E95A5]">
                {row.label}
              </span>
              {row.badge && (
                <span className="rounded-md border border-white/[0.1] bg-[#14171E] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#F4F5F7]">
                  {row.badge}
                </span>
              )}
            </div>
            <div className="flex items-center justify-center gap-2">
              {row.cards.map((card) =>
                card.placeholder ? (
                  <div
                    key={card.id}
                    className="flex h-[94px] w-[68px] items-center justify-center rounded-lg border border-dashed border-[#E6B23C]/30 bg-[#0A1E18]/50 font-mono text-[9px] text-[#8E95A5]"
                  >
                    {card.placeholderLabel ?? ''}
                  </div>
                ) : card.hidden ? (
                  <div
                    key={card.id}
                    className="flex h-[94px] w-[68px] items-center justify-center rounded-lg border border-[#E6B23C]/40 bg-[#12151E] font-mono text-[9px] text-[#E6B23C]"
                  >
                    FHE
                  </div>
                ) : (
                  <div
                    key={card.id}
                    className={[
                      'flex h-[94px] w-[68px] flex-col items-center justify-center rounded-lg border border-[#D4C5A3] bg-[#F7F4EC] font-display font-bold',
                      isRedSuit(card.suit) ? 'text-[#B91C1C]' : 'text-[#12151C]',
                      card.dimmed ? 'opacity-50' : '',
                      card.highlight ? 'ring-2 ring-[#E6B23C]' : '',
                    ].join(' ')}
                  >
                    <span className="text-[18px] leading-none">{card.rank}</span>
                    <span className="text-[20px] leading-none">{suitSymbol(card.suit)}</span>
                  </div>
                ),
              )}
            </div>
          </div>
        ))}
      </div>
      {potAmount > 0 && (
        <div className="mt-2 rounded-md border border-[#E6B23C]/30 bg-[#14171E]/90 px-3 py-1 font-mono-num text-[11px] font-semibold text-[#E6B23C]">
          {potLabel ?? `${potAmount} cUSDT`}
        </div>
      )}
      {centerOverlay && (
        <div className="pointer-events-auto absolute inset-0 flex items-center justify-center">
          {centerOverlay}
        </div>
      )}
    </div>
  );
}

function getToneAccentClass(tone: TableCardRow['tone'], winner?: boolean): string {
  if (winner || tone === 'gold') return 'border-[#E6B23C]/65 text-[#E6B23C]';
  if (tone === 'win') return 'border-[#34D399]/55 text-[#34D399]';
  if (tone === 'loss') return 'border-[#F2485B]/55 text-[#F2485B]';
  if (tone === 'blue') return 'border-[#38BDF8]/55 text-[#38BDF8]';
  return 'border-white/[0.12] text-[#F4F5F7]';
}

export function ThreeCardTableStage({
  rows,
  layout = 'rows',
  tableVariant = 'blackjack',
  potAmount = 0,
  potLabel,
  tableInscription,
  outcome = null,
  centerOverlay,
  className,
}: ThreeCardTableStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const hudRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const potHudRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const layoutState = useMemo(() => computeTableLayout(rows, layout), [rows, layout]);

  const propsRef = useRef({
    rows,
    layout,
    layoutState,
    potAmount,
    outcome,
  });
  propsRef.current = { rows, layout, layoutState, potAmount, outcome };

  const syncCardsRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    syncCardsRef.current?.();
  }, [rows, layout, potAmount, outcome]);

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
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const scene = new THREE.Scene();

    // Angled 3/4 Monte Carlo salon camera
    const camera = new THREE.PerspectiveCamera(32, 1, 0.2, 60);
    const camLookTarget = new THREE.Vector3(0, -0.06, 0.08);

    // PMREM RoomEnvironment studio reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.94;
    roomEnv.dispose();
    pmrem.dispose();

    // Swiss Luxury Salon Studio Lighting Stack + Soft PCF Shadows
    const hemiLight = new THREE.HemisphereLight(0xfff1d8, 0x0b1d17, 0.44);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff2da, 2.15);
    keyLight.position.set(2.8, 9.4, 4.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -6.0;
    keyLight.shadow.camera.right = 6.0;
    keyLight.shadow.camera.top = 4.4;
    keyLight.shadow.camera.bottom = -4.4;
    keyLight.shadow.camera.near = 2.0;
    keyLight.shadow.camera.far = 19.0;
    keyLight.shadow.bias = -0.00045;
    keyLight.shadow.normalBias = 0.014;
    keyLight.shadow.radius = 2.8;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xa6bddb, 0.78);
    fillLight.position.set(-5.2, 5.0, 3.8);
    scene.add(fillLight);

    const goldRim = new THREE.PointLight(0xe6b23c, 5.0, 18, 1.45);
    goldRim.position.set(0.8, 3.6, -5.0);
    scene.add(goldRim);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    // Deterministic GPU resource trackers
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];
    const frontTexCache = new Map<string, THREE.CanvasTexture>();

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      textures.push(t);
      return t;
    };

    const getCardFrontTexture = (rank: TableCardRank, suit: TableCardSuit): THREE.CanvasTexture => {
      const key = `${rank}-${suit}`;
      let cached = frontTexCache.get(key);
      if (!cached) {
        cached = buildCardFrontTexture(rank, suit, maxAnisotropy);
        frontTexCache.set(key, cached);
      }
      return cached;
    };

    // Build shared procedural PBR texture kits
    const baizeTex = buildBaizeTextures(tableVariant, tableInscription, maxAnisotropy);
    trackTex(baizeTex.map);
    trackTex(baizeTex.bumpMap);
    trackTex(baizeTex.roughnessMap);

    const woodTex = buildMahoganyRailTextures(maxAnisotropy);
    trackTex(woodTex.map);
    trackTex(woodTex.bumpMap);
    trackTex(woodTex.roughnessMap);

    const backTex = buildCardBackTextures(maxAnisotropy);
    trackTex(backTex.map);
    trackTex(backTex.bumpMap);
    trackTex(backTex.roughnessMap);

    const linenBumpTex = trackTex(buildLinenBumpTexture());
    const shadowTex = trackTex(buildSoftShadowTexture());
    const placeholderTex = trackTex(buildPlaceholderSlotTexture());
    const deckSideTex = trackTex(buildDeckStackSideTexture());

    // Shared PBR Material Library
    const baizeMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: baizeTex.map,
        bumpMap: baizeTex.bumpMap,
        bumpScale: 0.012,
        roughnessMap: baizeTex.roughnessMap,
        roughness: 0.94,
        metalness: 0.0,
        sheen: 0.38,
        sheenRoughness: 0.72,
        sheenColor: new THREE.Color(0x286752),
        envMapIntensity: 0.42,
      }),
    );

    const mahoganyMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: woodTex.map,
        bumpMap: woodTex.bumpMap,
        bumpScale: 0.014,
        roughnessMap: woodTex.roughnessMap,
        roughness: 0.88,
        metalness: 0.05,
        clearcoat: 0.82,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.2,
      }),
    );

    const brushedBrassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        metalness: 0.94,
        roughness: 0.24,
        clearcoat: 0.28,
        clearcoatRoughness: 0.18,
        envMapIntensity: 1.4,
      }),
    );

    const titaniumMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x232a39,
        metalness: 0.8,
        roughness: 0.34,
        envMapIntensity: 1.15,
      }),
    );

    const smokedGlassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x181f2b,
        metalness: 0.08,
        roughness: 0.08,
        transparent: true,
        opacity: 0.42,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.65,
        depthWrite: false,
      }),
    );

    const ivoryEdgeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf1ece1,
        roughness: 0.48,
        metalness: 0.02,
        envMapIntensity: 0.7,
      }),
    );

    const cardBackMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: backTex.map,
        bumpMap: backTex.bumpMap,
        bumpScale: 0.018,
        roughnessMap: backTex.roughnessMap,
        roughness: 0.86,
        metalness: 0.22,
        clearcoat: 0.34,
        clearcoatRoughness: 0.22,
        envMapIntensity: 1.25,
      }),
    );

    const placeholderMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: placeholderTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      }),
    );

    // =========================================================================
    // 1. LUXURY MONTE CARLO SCULPTED TABLETOP ASSEMBLY
    // =========================================================================
    const tableRoot = new THREE.Group();
    tableRoot.name = 'monteCarloCardTable';
    scene.add(tableRoot);

    // Emerald-slate baize playing bed (planar top surface at y = 0)
    const baizeShape = createRoundedRectShape(TABLE_W, TABLE_D, TABLE_CORNER_R);
    const baizeGeo = trackGeo(
      new THREE.ExtrudeGeometry(baizeShape, {
        depth: 0.14,
        bevelEnabled: false,
        curveSegments: 24,
      }),
    );
    baizeGeo.rotateX(Math.PI / 2); // Top cap sits at y = 0, extrudes downward to y = -0.14

    // Exact top-down planar UVs mapped [0..1] across TABLE_W x TABLE_D
    const bPos = baizeGeo.attributes.position;
    const bUv = baizeGeo.attributes.uv;
    for (let i = 0; i < bPos.count; i += 1) {
      const px = bPos.getX(i);
      const pz = bPos.getZ(i);
      bUv.setXY(i, px / TABLE_W + 0.5, 0.5 - pz / TABLE_D);
    }
    bUv.needsUpdate = true;

    const baizeMesh = new THREE.Mesh(baizeGeo, baizeMat);
    baizeMesh.name = 'emeraldBaizeTabletop';
    baizeMesh.receiveShadow = true;
    tableRoot.add(baizeMesh);

    // Sculpted Curved Mahogany Outer Bumper Rail
    const outerRailShape = createRoundedRectShape(
      TABLE_W + RAIL_PAD * 2,
      TABLE_D + RAIL_PAD * 2,
      TABLE_CORNER_R + RAIL_PAD,
    );
    outerRailShape.holes.push(createRoundedRectPath(TABLE_W - 0.04, TABLE_D - 0.04, TABLE_CORNER_R - 0.02));
    const railGeo = trackGeo(
      new THREE.ExtrudeGeometry(outerRailShape, {
        depth: 0.24,
        bevelEnabled: true,
        bevelThickness: 0.085,
        bevelSize: 0.085,
        bevelSegments: 5,
        curveSegments: 24,
      }),
    );
    railGeo.rotateX(-Math.PI / 2);
    const railMesh = new THREE.Mesh(railGeo, mahoganyMat);
    railMesh.position.y = -0.06;
    railMesh.castShadow = true;
    railMesh.receiveShadow = true;
    railMesh.name = 'mahoganyBumperRail';
    tableRoot.add(railMesh);

    // Inner Brushed-Brass Trim Collar (between baize drop and mahogany rail)
    const innerTrimShape = createRoundedRectShape(TABLE_W + 0.06, TABLE_D + 0.06, TABLE_CORNER_R + 0.03);
    innerTrimShape.holes.push(createRoundedRectPath(TABLE_W - 0.07, TABLE_D - 0.07, TABLE_CORNER_R - 0.03));
    const innerTrimGeo = trackGeo(
      new THREE.ExtrudeGeometry(innerTrimShape, {
        depth: 0.032,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 2,
        curveSegments: 24,
      }),
    );
    innerTrimGeo.rotateX(-Math.PI / 2);
    const innerTrimMesh = new THREE.Mesh(innerTrimGeo, brushedBrassMat);
    innerTrimMesh.position.y = 0.004;
    innerTrimMesh.name = 'innerBrassTrim';
    tableRoot.add(innerTrimMesh);

    // Outer Brushed-Brass Accent Lip along Mahogany Shoulder
    const outerBrassShape = createRoundedRectShape(
      TABLE_W + RAIL_PAD * 2 + 0.14,
      TABLE_D + RAIL_PAD * 2 + 0.14,
      TABLE_CORNER_R + RAIL_PAD + 0.07,
    );
    outerBrassShape.holes.push(
      createRoundedRectPath(
        TABLE_W + RAIL_PAD * 2 + 0.04,
        TABLE_D + RAIL_PAD * 2 + 0.04,
        TABLE_CORNER_R + RAIL_PAD + 0.02,
      ),
    );
    const outerBrassGeo = trackGeo(
      new THREE.ExtrudeGeometry(outerBrassShape, {
        depth: 0.026,
        bevelEnabled: true,
        bevelThickness: 0.006,
        bevelSize: 0.006,
        bevelSegments: 2,
        curveSegments: 24,
      }),
    );
    outerBrassGeo.rotateX(-Math.PI / 2);
    const outerBrassMesh = new THREE.Mesh(outerBrassGeo, brushedBrassMat);
    outerBrassMesh.position.y = 0.06;
    outerBrassMesh.name = 'outerBrassAccentStrip';
    tableRoot.add(outerBrassMesh);

    // Brushed-Titanium Architectural Plinth Apron under Mahogany Rail
    const plinthShape = createRoundedRectShape(
      TABLE_W + RAIL_PAD * 1.75,
      TABLE_D + RAIL_PAD * 1.75,
      TABLE_CORNER_R + RAIL_PAD * 0.85,
    );
    const plinthGeo = trackGeo(
      new THREE.ExtrudeGeometry(plinthShape, {
        depth: 0.24,
        bevelEnabled: false,
        curveSegments: 24,
      }),
    );
    plinthGeo.rotateX(Math.PI / 2);
    const plinthMesh = new THREE.Mesh(plinthGeo, titaniumMat);
    plinthMesh.position.y = -0.14;
    plinthMesh.name = 'titaniumTablePlinth';
    tableRoot.add(plinthMesh);

    // Soft Grounding Contact Shadow beneath Tabletop
    const tableShadowGeo = trackGeo(new THREE.PlaneGeometry(TABLE_W + 3.2, TABLE_D + 3.0));
    const tableShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      }),
    );
    const tableShadow = new THREE.Mesh(tableShadowGeo, tableShadowMat);
    tableShadow.rotation.x = -Math.PI / 2;
    tableShadow.position.y = -0.39;
    scene.add(tableShadow);

    // =========================================================================
    // 2. TRANSLUCENT SMOKED-GLASS DEALING SHOE (TOP-RIGHT RAIL)
    // =========================================================================
    const shoeGroup = new THREE.Group();
    shoeGroup.name = 'smokedGlassDealingShoe';
    shoeGroup.position.copy(SHOE_POS);
    shoeGroup.rotation.y = SHOE_YAW;
    tableRoot.add(shoeGroup);

    // Machined titanium base sled
    const shoeBaseGeo = trackGeo(new THREE.BoxGeometry(0.92, 0.052, 1.62));
    const shoeBase = new THREE.Mesh(shoeBaseGeo, titaniumMat);
    shoeBase.position.y = 0.026;
    shoeBase.castShadow = true;
    shoeBase.receiveShadow = true;
    shoeGroup.add(shoeBase);

    // Brushed-brass front dispensing lip & edge runners
    const shoeLipGeo = trackGeo(new THREE.BoxGeometry(0.94, 0.024, 0.14));
    const shoeLip = new THREE.Mesh(shoeLipGeo, brushedBrassMat);
    shoeLip.position.set(0, 0.048, 0.78);
    shoeGroup.add(shoeLip);

    // Stacked Deck sitting inside shoe (with visible card edge striations + FHE card back on front)
    const deckSideMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: deckSideTex,
        roughness: 0.56,
        metalness: 0.04,
      }),
    );
    const deckGeo = trackGeo(new THREE.BoxGeometry(0.76, 0.44, 0.94));
    const deckMesh = new THREE.Mesh(deckGeo, [
      deckSideMat,
      deckSideMat,
      cardBackMat,
      deckSideMat,
      cardBackMat,
      deckSideMat,
    ]);
    deckMesh.position.set(0, 0.28, 0.16);
    deckMesh.rotation.x = 0.22;
    deckMesh.castShadow = true;
    deckMesh.name = 'shoeCardStack';
    shoeGroup.add(deckMesh);

    // Brass Weighted Roller Wedge behind card deck
    const rollerGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.72, 24));
    rollerGeo.rotateZ(Math.PI / 2);
    const rollerMesh = new THREE.Mesh(rollerGeo, brushedBrassMat);
    rollerMesh.position.set(0, 0.2, -0.44);
    rollerMesh.castShadow = true;
    shoeGroup.add(rollerMesh);

    // Smoked-glass side panels & sloped top hood
    const sideWallGeo = trackGeo(new THREE.BoxGeometry(0.035, 0.52, 1.56));
    const leftWall = new THREE.Mesh(sideWallGeo, smokedGlassMat);
    leftWall.position.set(-0.44, 0.3, -0.02);
    const rightWall = new THREE.Mesh(sideWallGeo, smokedGlassMat);
    rightWall.position.set(0.44, 0.3, -0.02);
    shoeGroup.add(leftWall, rightWall);

    const topHoodGeo = trackGeo(new THREE.BoxGeometry(0.91, 0.032, 1.38));
    const topHood = new THREE.Mesh(topHoodGeo, smokedGlassMat);
    topHood.position.set(0, 0.56, -0.08);
    topHood.rotation.x = 0.06;
    shoeGroup.add(topHood);

    const frontFaceGeo = trackGeo(new THREE.BoxGeometry(0.91, 0.44, 0.032));
    const frontFace = new THREE.Mesh(frontFaceGeo, smokedGlassMat);
    frontFace.position.set(0, 0.34, 0.68);
    frontFace.rotation.x = 0.22;
    shoeGroup.add(frontFace);

    // Precision thin brass rail bars edging the smoked-glass shoe
    const brassBarGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.022, 1.58));
    const leftTopBar = new THREE.Mesh(brassBarGeo, brushedBrassMat);
    leftTopBar.position.set(-0.44, 0.565, -0.02);
    const rightTopBar = new THREE.Mesh(brassBarGeo, brushedBrassMat);
    rightTopBar.position.set(0.44, 0.565, -0.02);
    shoeGroup.add(leftTopBar, rightTopBar);

    // =========================================================================
    // 3. PHYSICAL 3D BANDED CASINO CHIP STACKS (DYNAMIC BY POT AMOUNT)
    // =========================================================================
    const chipsRoot = new THREE.Group();
    chipsRoot.name = 'casinoChipStacks';
    tableRoot.add(chipsRoot);

    const chipGeo = trackGeo(new THREE.CylinderGeometry(0.255, 0.255, 0.056, 30));
    const chipMatSets = [
      buildChipMaterialSet('#161A22', '#E6B23C', '#D6A134', '100', maxAnisotropy),
      buildChipMaterialSet('#D6A134', '#161A22', '#F4F5F7', '50', maxAnisotropy),
      buildChipMaterialSet('#F2EFE6', '#143A2E', '#E6B23C', '25', maxAnisotropy),
    ];
    for (const set of chipMatSets) {
      trackMat(set.sideMat);
      trackMat(set.topMat);
      for (const tex of set.textures) trackTex(tex);
    }

    const chipShadowGeo = trackGeo(new THREE.PlaneGeometry(0.68, 0.68));
    const chipShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      }),
    );

    const stackOffsets: readonly [number, number][] = [
      [0, 0],
      [-0.56, 0.24],
      [0.54, 0.22],
    ];
    const chipStackShadows: THREE.Mesh[] = stackOffsets.map(([ox, oz]) => {
      const m = new THREE.Mesh(chipShadowGeo, chipShadowMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(ox, 0.004, oz);
      m.visible = false;
      chipsRoot.add(m);
      return m;
    });

    interface ChipSlot {
      mesh: THREE.Mesh;
      stackIdx: number;
      tierIdx: number;
      jitterX: number;
      jitterZ: number;
      baseYaw: number;
      currentScale: number;
      targetVisible: boolean;
    }

    const chipPool: ChipSlot[] = [];
    for (let i = 0; i < MAX_CHIPS; i += 1) {
      const stackIdx = i % 3;
      const tierIdx = Math.floor(i / 3);
      const matSet = chipMatSets[stackIdx];
      const mesh = new THREE.Mesh(chipGeo, [matSet.sideMat, matSet.topMat, matSet.topMat]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      const jitterX = Math.sin(i * 7.3) * 0.011;
      const jitterZ = Math.cos(i * 5.9) * 0.011;
      const baseYaw = (i * 0.77) % TWO_PI;
      mesh.rotation.y = baseYaw;
      chipsRoot.add(mesh);
      chipPool.push({
        mesh,
        stackIdx,
        tierIdx,
        jitterX,
        jitterZ,
        baseYaw,
        currentScale: 0,
        targetVisible: false,
      });
    }

    // =========================================================================
    // 4. SHARED 3D BEVELED PLAYING CARD GEOMETRY KIT + PLACEHOLDER SLOTS
    // =========================================================================
    const cardCoreShape = createRoundedRectShape(
      BASE_CARD_W - 0.008,
      BASE_CARD_H - 0.008,
      CARD_CORNER_R,
    );
    const cardCoreGeo = trackGeo(
      new THREE.ExtrudeGeometry(cardCoreShape, {
        depth: CARD_THICKNESS - 0.008,
        bevelEnabled: true,
        bevelThickness: 0.004,
        bevelSize: 0.004,
        bevelSegments: 2,
        curveSegments: 10,
      }),
    );
    cardCoreGeo.center();
    cardCoreGeo.rotateX(-Math.PI / 2); // Card lies flat in XZ with thickness along Y

    const buildCardFaceGeo = (facingUp: boolean): THREE.BufferGeometry => {
      const insetW = BASE_CARD_W - 0.014;
      const insetH = BASE_CARD_H - 0.014;
      const shape = createRoundedRectShape(insetW, insetH, CARD_CORNER_R - 0.004);
      const geo = trackGeo(new THREE.ShapeGeometry(shape, 10));
      // Shape is in XY; map UVs cleanly to [0..1]x[0..1] BEFORE rotating into XZ
      const pos = geo.attributes.position;
      const uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i += 1) {
        const px = pos.getX(i);
        const py = pos.getY(i);
        uv.setXY(i, px / insetW + 0.5, py / insetH + 0.5);
      }
      uv.needsUpdate = true;
      if (facingUp) {
        // Rotate -PI/2 around X: +X stays +X, +Y becomes -Z (top of card away from camera), normal points +Y
        geo.rotateX(-Math.PI / 2);
      } else {
        // Back face sits at -Y, normal points -Y; when card flips rotZ = PI, +X flips to -X, -Y becomes +Y!
        // Rotating +PI/2 around X and PI around Z makes back face read upright when rotZ = PI!
        geo.rotateX(Math.PI / 2);
        geo.rotateY(Math.PI);
      }
      return geo;
    };

    const cardFrontGeo = buildCardFaceGeo(true);
    const cardBackGeo = buildCardFaceGeo(false);

    // Subtle beveled highlight rim frame around card edge
    const rimOuter = createRoundedRectShape(
      BASE_CARD_W + 0.048,
      BASE_CARD_H + 0.048,
      CARD_CORNER_R + 0.022,
    );
    rimOuter.holes.push(
      createRoundedRectPath(BASE_CARD_W - 0.01, BASE_CARD_H - 0.01, CARD_CORNER_R - 0.004),
    );
    const cardRimGeo = trackGeo(new THREE.ShapeGeometry(rimOuter, 10));
    cardRimGeo.rotateX(-Math.PI / 2);

    const cardShadowGeo = trackGeo(new THREE.PlaneGeometry(BASE_CARD_W * 1.24, BASE_CARD_H * 1.22));
    const placeholderGeo = trackGeo(new THREE.PlaneGeometry(BASE_CARD_W, BASE_CARD_H));

    const cardsLayer = new THREE.Group();
    cardsLayer.name = 'activePlayingCards';
    tableRoot.add(cardsLayer);

    const placeholdersLayer = new THREE.Group();
    placeholdersLayer.name = 'emptySlotDecals';
    tableRoot.add(placeholdersLayer);

    const placeholderPool: THREE.Mesh[] = [];
    for (let i = 0; i < 8; i += 1) {
      const m = new THREE.Mesh(placeholderGeo, placeholderMat);
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      placeholdersLayer.add(m);
      placeholderPool.push(m);
    }

    const actors = new Map<string, CardActor>();

    const createCardActor = (slot: ComputedCardSlot, staggerIdx: number): CardActor => {
      const root = new THREE.Group();
      root.name = `card_${slot.card.id}`;

      const flipGroup = new THREE.Group();
      root.add(flipGroup);

      const coreMesh = new THREE.Mesh(cardCoreGeo, ivoryEdgeMat);
      coreMesh.castShadow = true;
      coreMesh.receiveShadow = true;
      flipGroup.add(coreMesh);

      const frontTex = getCardFrontTexture(slot.card.rank, slot.card.suit);
      const frontMat = new THREE.MeshPhysicalMaterial({
        map: frontTex,
        bumpMap: linenBumpTex,
        bumpScale: 0.003,
        roughness: 0.84,
        metalness: 0.0,
        clearcoat: 0.0,
        envMapIntensity: 0.22,
      });

      const frontMesh = new THREE.Mesh(cardFrontGeo, frontMat);
      frontMesh.position.y = CARD_HALF_T + 0.0012;
      frontMesh.receiveShadow = true;
      flipGroup.add(frontMesh);

      const backMesh = new THREE.Mesh(cardBackGeo, cardBackMat);
      backMesh.position.y = -CARD_HALF_T - 0.0012;
      backMesh.receiveShadow = true;
      flipGroup.add(backMesh);

      const rimMat = new THREE.MeshBasicMaterial({
        color: 0xe6b23c,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const rimMesh = new THREE.Mesh(cardRimGeo, rimMat);
      rimMesh.position.y = 0;
      flipGroup.add(rimMesh);

      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      });
      const shadowMesh = new THREE.Mesh(cardShadowGeo, shadowMat);
      shadowMesh.rotation.x = -Math.PI / 2;
      cardsLayer.add(shadowMesh);
      cardsLayer.add(root);

      const isHidden = Boolean(slot.card.hidden);
      const startPos = SHOE_MOUTH.clone();
      const targetPos = new THREE.Vector3(slot.x, slot.y, slot.z);

      // Cards always exit the shoe face-down and flip face-up during arrival if !hidden
      const initialFlipAngle = Math.PI;
      const targetFlipAngle = isHidden ? Math.PI : 0;

      root.position.copy(startPos);
      root.scale.setScalar(slot.scale * 0.72);
      flipGroup.rotation.z = initialFlipAngle;
      shadowMesh.position.set(startPos.x, 0.003, startPos.z);

      return {
        id: slot.card.id,
        rank: slot.card.rank,
        suit: slot.card.suit,
        hidden: isHidden,
        highlight: slot.card.highlight,
        rowWinner: slot.rowWinner,
        dimmed: Boolean(slot.card.dimmed),
        root,
        flipGroup,
        frontMesh,
        frontMat,
        rimMesh,
        rimMat,
        shadowMesh,
        shadowMat,
        pos: startPos.clone(),
        startPos,
        targetPos,
        scale: slot.scale * 0.72,
        targetScale: slot.scale,
        dealProgress: 0,
        dealDelay: staggerIdx * 0.065,
        dealStartTime: performance.now(),
        flipAngle: initialFlipAngle,
        flipStartAngle: initialFlipAngle,
        flipTargetAngle: targetFlipAngle,
        flipProgress: isHidden ? 1 : 0,
        flipStartTime: performance.now(),
        highlightMix: 0,
        dimMix: slot.card.dimmed ? 1 : 0,
        rimColor: new THREE.Color(0xe6b23c),
        active: true,
      };
    };

    const disposeActor = (actor: CardActor) => {
      cardsLayer.remove(actor.root);
      cardsLayer.remove(actor.shadowMesh);
      actor.frontMat.dispose();
      actor.rimMat.dispose();
      actor.shadowMat.dispose();
    };

    const resolveRimColor = (
      highlight: TableCardItem['highlight'],
      rowWinner: boolean,
    ): { active: boolean; hex: number } => {
      if (highlight === 'win') return { active: true, hex: 0x34d399 };
      if (highlight === 'loss') return { active: true, hex: 0xf2485b };
      if (highlight === 'gold' || highlight === true || rowWinner) {
        return { active: true, hex: 0xe6b23c };
      }
      return { active: false, hex: 0xe6b23c };
    };

    // Synchronize declarative React card rows & pot into live 3D actors
    const syncSceneFromProps = () => {
      const { layoutState: ls, potAmount: pot } = propsRef.current;

      // 1. Update chip stack target positions & visibility
      chipsRoot.position.copy(ls.chipOrigin);
      const desiredChips =
        pot > 0 ? Math.min(MAX_CHIPS, Math.max(3, Math.round(Math.log2(pot + 1) * 2.5))) : 0;

      const stackCounts = [0, 0, 0];
      for (let i = 0; i < chipPool.length; i += 1) {
        const slot = chipPool[i];
        const show = i < desiredChips;
        slot.targetVisible = show;
        if (show) stackCounts[slot.stackIdx] += 1;
      }
      chipStackShadows.forEach((m, idx) => {
        m.visible = stackCounts[idx] > 0;
      });

      // 2. Sync placeholders & playing cards
      let phIdx = 0;
      const seenIds = new Set<string>();
      let newDealCounter = 0;

      for (const slot of ls.slots) {
        if (slot.card.placeholder) {
          if (phIdx < placeholderPool.length) {
            const ph = placeholderPool[phIdx];
            ph.visible = true;
            ph.position.set(slot.x, 0.004, slot.z);
            ph.scale.set(slot.scale, slot.scale, 1);
            phIdx += 1;
          }
          continue;
        }

        seenIds.add(slot.card.id);
        const existing = actors.get(slot.card.id);
        const rimInfo = resolveRimColor(slot.card.highlight, slot.rowWinner);

        if (!existing) {
          const actor = createCardActor(slot, newDealCounter);
          actor.rimColor.setHex(rimInfo.hex);
          actor.rimMat.color.copy(actor.rimColor);
          actors.set(slot.card.id, actor);
          newDealCounter += 1;
        } else {
          existing.active = true;
          existing.targetPos.set(slot.x, slot.y, slot.z);
          existing.targetScale = slot.scale;
          existing.highlight = slot.card.highlight;
          existing.rowWinner = slot.rowWinner;
          existing.dimmed = Boolean(slot.card.dimmed);
          existing.rimColor.setHex(rimInfo.hex);
          existing.rimMat.color.copy(existing.rimColor);

          // If rank or suit changed on an existing stable slot (e.g. Hi-Lo next card reveal)
          if (existing.rank !== slot.card.rank || existing.suit !== slot.card.suit) {
            existing.rank = slot.card.rank;
            existing.suit = slot.card.suit;
            existing.frontMat.map = getCardFrontTexture(slot.card.rank, slot.card.suit);
            existing.frontMat.needsUpdate = true;
          }

          // Trigger crisp 3D flip animation on hidden state transition
          const nextHidden = Boolean(slot.card.hidden);
          if (existing.hidden !== nextHidden) {
            existing.hidden = nextHidden;
            existing.flipStartAngle = existing.flipAngle;
            existing.flipTargetAngle = nextHidden ? Math.PI : 0;
            existing.flipProgress = 0;
            existing.flipStartTime = performance.now();
          }
        }
      }

      // Hide unused placeholder slots
      for (let i = phIdx; i < placeholderPool.length; i += 1) {
        placeholderPool[i].visible = false;
      }

      // Remove cards no longer present in the declarative state
      for (const [id, actor] of actors.entries()) {
        if (!seenIds.has(id)) {
          disposeActor(actor);
          actors.delete(id);
        }
      }
    };

    syncCardsRef.current = syncSceneFromProps;
    syncSceneFromProps();

    // =========================================================================
    // 5. RESPONSIVE CAMERA FRAMING + POINTER PARALLAX + 60FPS ANIMATION LOOP
    // =========================================================================
    let baseCamDist = 12.2;
    let viewportW = 1;
    let viewportH = 1;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      viewportW = Math.max(1, Math.floor(rect.width));
      viewportH = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(viewportW, viewportH, false);

      const aspect = viewportW / viewportH;
      camera.aspect = aspect;
      // Keep full sculpted mahogany rail + shoe + chip stacks framed, with tighter zoom on mobile for crisp card readability
      const isCompact = viewportW < 640 || aspect < 1.35;
      baseCamDist = isCompact
        ? Math.max(10.8, 15.2 / Math.max(0.82, aspect))
        : Math.max(10.8, 18.8 / Math.max(0.85, aspect));
      camera.position.set(0, baseCamDist * (isCompact ? 0.79 : 0.77), baseCamDist * (isCompact ? 0.61 : 0.635));
      camera.lookAt(camLookTarget);
      camera.updateProjectionMatrix();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const pointer = { x: 0, y: 0, smoothX: 0, smoothY: 0 };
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

    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const projVec = new THREE.Vector3();
    const whiteCol = new THREE.Color(0xffffff);
    const dimmedCol = new THREE.Color(0x8a909e);
    const tmpCol = new THREE.Color();

    let rafId: number | null = null;
    const clockStart = performance.now();
    let prevTime = clockStart;

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      const elapsed = (now - clockStart) / 1000;
      const reducedMotion = Boolean(reducedMotionQuery?.matches);
      const { layoutState: ls, outcome: currentOutcome, potAmount: currentPot } = propsRef.current;

      // Subtle camera hover parallax
      const pDamp = 1 - Math.exp(-dt * 5.8);
      pointer.smoothX += (pointer.x - pointer.smoothX) * pDamp;
      pointer.smoothY += (pointer.y - pointer.smoothY) * pDamp;

      const parX = reducedMotion ? 0 : pointer.smoothX * 0.46;
      const parY = reducedMotion ? 0 : -pointer.smoothY * 0.24;
      camera.position.set(parX, baseCamDist * 0.77 + parY, baseCamDist * 0.635);
      camera.lookAt(camLookTarget);
      camera.updateMatrixWorld();

      // Subtle outcome rim lighting accent
      const targetRim = currentOutcome === 'win' ? 6.6 : currentOutcome === 'loss' ? 3.8 : 5.0;
      goldRim.intensity += (targetRim - goldRim.intensity) * (1 - Math.exp(-dt * 4.5));

      // Animate physical 3D casino chip stacks
      const chipDamp = 1 - Math.exp(-dt * 12);
      for (let i = 0; i < chipPool.length; i += 1) {
        const slot = chipPool[i];
        const targetS = slot.targetVisible ? 1 : 0;
        slot.currentScale += (targetS - slot.currentScale) * chipDamp;
        if (slot.currentScale < 0.02) {
          slot.mesh.visible = false;
        } else {
          slot.mesh.visible = true;
          const [ox, oz] = stackOffsets[slot.stackIdx];
          const dropY = (1 - slot.currentScale) * 0.35;
          slot.mesh.position.set(
            ox + slot.jitterX,
            0.029 + slot.tierIdx * 0.056 + dropY,
            oz + slot.jitterZ,
          );
          slot.mesh.scale.setScalar(slot.currentScale);
        }
      }

      // Animate every active 3D playing card (wall-clock deal arc, crisp 3D flip, smooth relayout)
      const dealDur = reducedMotion ? 0.1 : 0.34;
      const flipDur = reducedMotion ? 0.1 : 0.36;
      const moveDamp = 1 - Math.exp(-dt * 14);
      const stateDamp = 1 - Math.exp(-dt * 11);

      for (const actor of actors.values()) {
        // 1. Deal-from-shoe arc driven by real wall-clock elapsed time (never lags on low-FPS GPUs)
        let dealLift = 0;
        let dealYaw = 0;

        if (actor.dealProgress < 1) {
          const wallSinceDeal = Math.max(0, (now - actor.dealStartTime) / 1000);
          if (wallSinceDeal < actor.dealDelay) {
            actor.root.visible = false;
            actor.shadowMesh.visible = false;
            continue;
          }
          actor.root.visible = true;
          actor.shadowMesh.visible = true;
          actor.dealProgress = Math.min(1, (wallSinceDeal - actor.dealDelay) / dealDur);
          const p = actor.dealProgress;
          const ease = 1 - Math.pow(1 - p, 3);
          actor.pos.lerpVectors(actor.startPos, actor.targetPos, ease);
          dealLift = Math.sin(p * Math.PI) * 0.56;
          dealYaw = SHOE_YAW * (1 - ease);
          actor.scale = actor.targetScale * (0.76 + 0.24 * ease);

          // Flip face-up smoothly during flight when dealt revealed
          if (!actor.hidden && p >= 0.3 && actor.flipProgress < 1) {
            const fp = Math.min(1, (p - 0.3) / 0.7);
            const fEase = fp * fp * (3 - 2 * fp);
            actor.flipProgress = fp;
            actor.flipAngle =
              actor.flipStartAngle + (actor.flipTargetAngle - actor.flipStartAngle) * fEase;
          }
        } else {
          actor.root.visible = true;
          actor.shadowMesh.visible = true;
          // Smooth positional re-centering (e.g. Blackjack Hit fan expansion)
          actor.pos.lerp(actor.targetPos, moveDamp);
          actor.scale += (actor.targetScale - actor.scale) * moveDamp;
        }

        // 2. Independent 3D reveal flip (0 -> PI or PI -> 0) driven by wall-clock elapsed time
        let flipLift = 0;
        let flipPitch = 0;
        if (actor.dealProgress >= 1 && actor.flipProgress < 1) {
          const wallSinceFlip = Math.max(0, (now - actor.flipStartTime) / 1000);
          actor.flipProgress = Math.min(1, wallSinceFlip / flipDur);
          const fp = actor.flipProgress;
          const fEase = fp < 0.5 ? 4 * fp * fp * fp : 1 - Math.pow(-2 * fp + 2, 3) / 2;
          actor.flipAngle =
            actor.flipStartAngle + (actor.flipTargetAngle - actor.flipStartAngle) * fEase;
          const arc = Math.sin(fp * Math.PI);
          flipLift = reducedMotion ? 0 : arc * 0.44;
          flipPitch = reducedMotion ? 0 : -arc * 0.14;
        } else if (actor.dealProgress >= 1) {
          actor.flipAngle = actor.flipTargetAngle;
        }

        // 3. Highlight elevation & rim glow + dim toning
        const rimInfo = resolveRimColor(actor.highlight, actor.rowWinner);
        const targetHi = rimInfo.active ? 1 : 0;
        actor.highlightMix += (targetHi - actor.highlightMix) * stateDamp;

        const targetDim = actor.dimmed ? 1 : 0;
        actor.dimMix += (targetDim - actor.dimMix) * stateDamp;

        const hiLift = actor.highlightMix * 0.068;
        const hiPulse = rimInfo.active ? 0.66 + Math.sin(elapsed * 3.2) * 0.12 : 0;
        actor.rimMat.opacity = actor.highlightMix * hiPulse;

        tmpCol.copy(whiteCol).lerp(dimmedCol, actor.dimMix);
        actor.frontMat.color.copy(tmpCol);

        // Apply world transforms
        const totalY = actor.pos.y + dealLift + flipLift + hiLift;
        actor.root.position.set(actor.pos.x, totalY, actor.pos.z);
        actor.root.rotation.set(flipPitch + actor.highlightMix * 0.032, dealYaw, 0);
        actor.root.scale.setScalar(actor.scale);
        actor.flipGroup.rotation.z = actor.flipAngle;

        // Grounded dynamic contact shadow reacting smoothly to card lift & flip
        const heightAboveFelt = Math.max(0, totalY - CARD_HALF_T);
        const shadowScale = actor.scale * (1 + heightAboveFelt * 0.24);
        const flipNarrow = Math.max(0.32, Math.abs(Math.cos(actor.flipAngle)));
        actor.shadowMesh.position.set(
          actor.pos.x + heightAboveFelt * 0.14,
          0.003,
          actor.pos.z + heightAboveFelt * 0.14,
        );
        actor.shadowMesh.rotation.z = -dealYaw;
        actor.shadowMesh.scale.set(shadowScale * flipNarrow, shadowScale, 1);
        actor.shadowMat.opacity = Math.max(0.14, 0.56 - heightAboveFelt * 0.42);
      }

      // 4. Project 3D row anchors & chip pot label into pixel-locked HUD overlays (zero React re-renders)
      for (const anchor of ls.rowAnchors) {
        const el = hudRefs.current.get(anchor.id);
        if (!el) continue;
        projVec.set(anchor.x, anchor.y, anchor.z).project(camera);
        const px = (projVec.x * 0.5 + 0.5) * viewportW;
        const py = (-projVec.y * 0.5 + 0.5) * viewportH;
        const clampedX = Math.max(88, Math.min(viewportW - 88, px));
        const clampedY = Math.max(28, Math.min(viewportH - 28, py));
        const yAlign = anchor.align === 'above' ? '-100%' : anchor.align === 'below' ? '0%' : '-50%';
        el.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, ${yAlign})`;
        el.style.opacity = '1';
      }

      const potEl = potHudRef.current;
      if (potEl) {
        if (currentPot > 0) {
          projVec.set(ls.chipOrigin.x, 0.12, ls.chipOrigin.z + 0.78).project(camera);
          const px = (projVec.x * 0.5 + 0.5) * viewportW;
          const py = (-projVec.y * 0.5 + 0.5) * viewportH;
          const halfMarginX = viewportW < 520 ? 92 : 76;
          const clampedX = Math.max(halfMarginX, Math.min(viewportW - halfMarginX, px));
          const clampedY = Math.max(22, Math.min(viewportH - 16, py));
          potEl.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, 0%)`;
          potEl.style.opacity = '1';
        } else {
          potEl.style.opacity = '0';
        }
      }

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      syncCardsRef.current = null;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      for (const actor of actors.values()) {
        disposeActor(actor);
      }
      actors.clear();

      for (const tex of frontTexCache.values()) tex.dispose();
      frontTexCache.clear();

      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
      for (const tex of textures) tex.dispose();

      envRT.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, [tableVariant, tableInscription]);

  if (webglFailed) {
    return (
      <div className={['relative overflow-hidden', className ?? ''].join(' ')}>
        <CardTableFallback
          rows={rows}
          layout={layout}
          potAmount={potAmount}
          potLabel={potLabel}
          centerOverlay={centerOverlay}
        />
      </div>
    );
  }

  return (
    <div
      className={['relative select-none overflow-hidden', className ?? ''].join(' ')}
      aria-label="Interactive 3D Monte Carlo PBR Card Table"
    >
      {/* Real-Time Three.js WebGL Canvas Mount */}
      <div ref={mountRef} className="h-full w-full" />

      {/* Crisp Projected 3D Row HUD Labels (zero layout shift, pixel-locked to card rows) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {rows.map((row) => (
          <div
            key={row.id}
            ref={(node) => {
              if (node) hudRefs.current.set(row.id, node);
              else hudRefs.current.delete(row.id);
            }}
            style={{ opacity: 0, left: 0, top: 0 }}
            className="absolute will-change-transform transition-opacity duration-200"
          >
            <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0E1117]/90 px-3 py-1 backdrop-blur-xs shadow-[0_4px_14px_rgba(0,0,0,0.45)]">
              <span className="font-mono text-[11.5px] font-bold uppercase tracking-[0.12em] text-[#B4BBC9] whitespace-nowrap">
                {row.label}
              </span>
              {row.badge && (
                <span
                  className={[
                    'rounded border bg-[#161A23] px-2 py-0.5 font-mono-num text-[12.5px] font-bold tabular-nums whitespace-nowrap',
                    getToneAccentClass(row.tone, row.winner),
                  ].join(' ')}
                >
                  {row.badge}
                </span>
              )}
              {row.subBadge && (
                <span className="hidden sm:inline rounded border border-white/[0.08] bg-[#161A23] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#C2C8D4] whitespace-nowrap">
                  {row.subBadge}
                </span>
              )}
            </div>
          </div>
        ))}

        {/* 3D Chip Stack Pot / Stake Readout (desktop/tablet — hidden on narrow mobile so left card stays unobstructed) */}
        {potLabel && (
          <div
            ref={potHudRef}
            style={{ opacity: 0, left: 0, top: 0 }}
            className="hidden sm:block absolute will-change-transform transition-opacity duration-200"
          >
            <div className="rounded-md border border-[#E6B23C]/45 bg-[#0E1117]/92 px-3 py-0.5 font-mono-num text-[12px] font-bold tabular-nums text-[#F0C869] whitespace-nowrap shadow-[0_4px_12px_rgba(0,0,0,0.4)]">
              {potLabel}
            </div>
          </div>
        )}
      </div>

      {/* Optional Centered Interactive / Outcome Overlay */}
      {centerOverlay && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          {centerOverlay}
        </div>
      )}
    </div>
  );
}

export default ThreeCardTableStage;
