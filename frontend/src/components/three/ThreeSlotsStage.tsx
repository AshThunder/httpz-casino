import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type SlotSymbolId =
  | 'cipher7'
  | 'diamond'
  | 'crown'
  | 'bar'
  | 'bell'
  | 'spade'
  | 'lemon'
  | 'cherry';

export const SLOT_SYMBOL_ORDER: readonly SlotSymbolId[] = [
  'cipher7',
  'diamond',
  'crown',
  'bar',
  'bell',
  'spade',
  'lemon',
  'cherry',
] as const;

const SYMBOL_LABELS: Record<SlotSymbolId, string> = {
  cipher7: 'CIPHER-7',
  diamond: 'DIAMOND',
  crown: 'CROWN',
  bar: 'GOLD BAR',
  bell: 'BELL',
  spade: 'SPADE',
  lemon: 'LEMON',
  cherry: 'CHERRY',
};

export interface ThreeSlotsStageProps {
  /** Target rolled symbol indices [r0, r1, r2] in 0..7 matching SLOT_SYMBOL_ORDER */
  targets: [number, number, number];
  /** Incrementing trigger (> 0) that launches a staggered 3-reel mechanical spin */
  spinTrigger: number;
  /** Turbo drum speed toggle */
  turbo?: boolean;
  /** Whether a spin is actively running */
  spinning: boolean;
  /** Which reel positions [0, 1, 2] contributed to a winning payline match */
  winningReels?: [boolean, boolean, boolean];
  /** Fired the exact rAF frame each drum locks dead-center (0, 1, 2) */
  onReelLock?: (reelIndex: 0 | 1 | 2) => void;
  /** Fired once all three drums have locked dead-center */
  onSpinComplete?: () => void;
  /** Optional wrapper className */
  className?: string;
}

const SYMBOL_COUNT = SLOT_SYMBOL_ORDER.length; // 8
const STEP_ANGLE = (Math.PI * 2) / SYMBOL_COUNT; // PI / 4
const TWO_PI = Math.PI * 2;
const DRUM_R = 1.44;
const DRUM_W = 1.18;
const REEL_X: readonly [number, number, number] = [-1.36, 0, 1.36];

interface DrumStripTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
}

interface BrushedMetalTextures {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

/** Exact rotation.x bringing symbol index `idx` dead-center on the front horizontal payline (+Z, y=0) */
function canonicalRxForIndex(idx: number): number {
  const safe = ((idx % SYMBOL_COUNT) + SYMBOL_COUNT) % SYMBOL_COUNT;
  return -(safe + 0.5) * STEP_ANGLE;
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

/**
 * Draw one high-precision luxury symbol plaque into all four PBR maps (color, bump, roughness, metalness)
 * inside a 512x512 cell at vertical offset `y0`.
 */
function drawSymbolCell(
  id: SlotSymbolId,
  y0: number,
  cCtx: CanvasRenderingContext2D,
  bCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  mCtx: CanvasRenderingContext2D,
) {
  const S = 512;
  const cx = S / 2;
  const cy = y0 + S / 2 - 14;

  // 1. Deep obsidian enamel plaque backing with subtle center depth
  const bgGrad = cCtx.createRadialGradient(cx, cy - 20, 22, cx, y0 + S / 2, S * 0.62);
  bgGrad.addColorStop(0, '#181D29');
  bgGrad.addColorStop(0.55, '#10131C');
  bgGrad.addColorStop(1, '#090B10');
  cCtx.fillStyle = bgGrad;
  cCtx.fillRect(0, y0, S, S);

  bCtx.fillStyle = '#484848';
  bCtx.fillRect(0, y0, S, S);
  rCtx.fillStyle = '#868686'; // satin deep obsidian (~0.52 roughness)
  rCtx.fillRect(0, y0, S, S);
  mCtx.fillStyle = '#363636'; // enameled metal base
  mCtx.fillRect(0, y0, S, S);

  // Subtle horizontal brushed lathe micro-lines on drum surface
  for (let row = 6; row < S; row += 8) {
    cCtx.fillStyle = row % 16 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.12)';
    cCtx.fillRect(0, y0 + row, S, 2);
  }

  // Horizontal brushed-gold cell divider seams (top & bottom edge of each plaque)
  for (const [ctx, fill] of [
    [cCtx, '#C79632'],
    [bCtx, '#D8D8D8'],
    [rCtx, '#2C2C2C'],
    [mCtx, '#F2F2F2'],
  ] as const) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, y0, S, 5);
    ctx.fillRect(0, y0 + S - 5, S, 5);
  }

  // Recessed chamfered metallic gold inner plaque border
  const pad = 32;
  const borderW = S - pad * 2;
  const borderH = S - pad * 2;
  for (const [ctx, stroke, lw] of [
    [cCtx, 'rgba(230, 178, 60, 0.55)', 4.5],
    [bCtx, '#C8C8C8', 5],
    [rCtx, '#323232', 5],
    [mCtx, '#ECECEC', 5],
  ] as const) {
    drawRoundedRect(ctx, pad, y0 + pad, borderW, borderH, 24);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }

  // Four precision corner gold studs inside plaque
  const studOff = 54;
  const studs: readonly [number, number][] = [
    [studOff, y0 + studOff],
    [S - studOff, y0 + studOff],
    [studOff, y0 + S - studOff],
    [S - studOff, y0 + S - studOff],
  ];
  for (const [sx, sy] of studs) {
    for (const [ctx, fill] of [
      [cCtx, '#E6B23C'],
      [bCtx, '#EAEAEA'],
      [rCtx, '#282828'],
      [mCtx, '#F8F8F8'],
    ] as const) {
      ctx.beginPath();
      ctx.arc(sx, sy, 4.5, 0, TWO_PI);
      ctx.fillStyle = fill;
      ctx.fill();
    }
  }

  // Subtle recessed shadow disc behind symbol for sculptural contrast
  const halo = cCtx.createRadialGradient(cx, cy, 18, cx, cy, 152);
  halo.addColorStop(0, 'rgba(0, 0, 0, 0.52)');
  halo.addColorStop(0.7, 'rgba(0, 0, 0, 0.14)');
  halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  cCtx.fillStyle = halo;
  cCtx.beginPath();
  cCtx.arc(cx, cy, 152, 0, TWO_PI);
  cCtx.fill();

  // Helper to paint a path into bump/roughness/metalness simultaneously
  const fillPbrMask = (
    trace: (ctx: CanvasRenderingContext2D) => void,
    bumpHex: string,
    roughHex: string,
    metalHex: string,
  ) => {
    for (const [ctx, fill] of [
      [bCtx, bumpHex],
      [rCtx, roughHex],
      [mCtx, metalHex],
    ] as const) {
      ctx.save();
      trace(ctx);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.restore();
    }
  };

  // 2. Bespoke Swiss Luxury Symbol Emblems
  switch (id) {
    case 'cipher7': {
      // Sculpted brushed-gold vault emblem frame + beveled Cipher-7 numeral
      const traceHexCrest = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        for (let i = 0; i < 8; i += 1) {
          const a = (i / 8) * TWO_PI + Math.PI / 8;
          const x = cx + Math.cos(a) * 144;
          const y = cy + Math.sin(a) * 144;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
      };
      cCtx.save();
      traceHexCrest(cCtx);
      cCtx.fillStyle = '#121620';
      cCtx.fill();
      cCtx.strokeStyle = '#E6B23C';
      cCtx.lineWidth = 8;
      cCtx.stroke();
      cCtx.restore();

      for (const [ctx, stroke] of [
        [bCtx, '#E0E0E0'],
        [rCtx, '#282828'],
        [mCtx, '#F8F8F8'],
      ] as const) {
        ctx.save();
        traceHexCrest(ctx);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 10;
        ctx.stroke();
        ctx.restore();
      }

      const traceSeven = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        ctx.moveTo(cx - 86, cy - 88);
        ctx.lineTo(cx + 88, cy - 88);
        ctx.lineTo(cx + 88, cy - 52);
        ctx.lineTo(cx - 6, cy + 98);
        ctx.lineTo(cx - 58, cy + 98);
        ctx.lineTo(cx + 32, cy - 46);
        ctx.lineTo(cx - 86, cy - 46);
        ctx.closePath();
      };

      const g7 = cCtx.createLinearGradient(cx - 90, cy - 95, cx + 90, cy + 100);
      g7.addColorStop(0, '#FFF5CC');
      g7.addColorStop(0.32, '#F2C14E');
      g7.addColorStop(0.68, '#D99B24');
      g7.addColorStop(1, '#FFE28A');
      cCtx.save();
      traceSeven(cCtx);
      cCtx.fillStyle = g7;
      cCtx.fill();
      cCtx.strokeStyle = '#FFF6D6';
      cCtx.lineWidth = 4;
      cCtx.stroke();
      cCtx.restore();

      fillPbrMask(traceSeven, '#FFFFFF', '#222222', '#FAFAFA');

      // Precision titanium lock dot accent
      cCtx.beginPath();
      cCtx.arc(cx + 58, cy + 68, 18, 0, TWO_PI);
      cCtx.fillStyle = '#D5DCE8';
      cCtx.fill();
      cCtx.strokeStyle = '#E6B23C';
      cCtx.lineWidth = 4;
      cCtx.stroke();
      fillPbrMask(
        (ctx) => {
          ctx.beginPath();
          ctx.arc(cx + 58, cy + 68, 19, 0, TWO_PI);
        },
        '#EFEFEF',
        '#282828',
        '#F0F0F0',
      );
      break;
    }

    case 'diamond': {
      const traceGem = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        ctx.moveTo(cx - 82, cy - 84);
        ctx.lineTo(cx + 82, cy - 84);
        ctx.lineTo(cx + 136, cy - 16);
        ctx.lineTo(cx, cy + 118);
        ctx.lineTo(cx - 136, cy - 16);
        ctx.closePath();
      };

      const gemGrad = cCtx.createLinearGradient(cx - 120, cy - 90, cx + 110, cy + 120);
      gemGrad.addColorStop(0, '#D7F5EA');
      gemGrad.addColorStop(0.35, '#5FB596');
      gemGrad.addColorStop(0.75, '#1D6B53');
      gemGrad.addColorStop(1, '#0F3C2F');

      cCtx.save();
      traceGem(cCtx);
      cCtx.fillStyle = gemGrad;
      cCtx.fill();

      // Facet planes
      cCtx.beginPath();
      cCtx.moveTo(cx - 82, cy - 84);
      cCtx.lineTo(cx + 82, cy - 84);
      cCtx.lineTo(cx + 54, cy - 16);
      cCtx.lineTo(cx - 54, cy - 16);
      cCtx.closePath();
      cCtx.fillStyle = 'rgba(232, 255, 246, 0.36)';
      cCtx.fill();

      cCtx.beginPath();
      cCtx.moveTo(cx - 54, cy - 16);
      cCtx.lineTo(cx + 54, cy - 16);
      cCtx.lineTo(cx, cy + 118);
      cCtx.closePath();
      cCtx.fillStyle = 'rgba(130, 224, 190, 0.24)';
      cCtx.fill();

      cCtx.beginPath();
      cCtx.moveTo(cx + 54, cy - 16);
      cCtx.lineTo(cx + 136, cy - 16);
      cCtx.lineTo(cx, cy + 118);
      cCtx.closePath();
      cCtx.fillStyle = 'rgba(8, 30, 24, 0.38)';
      cCtx.fill();

      // Facet crisp wireframe lines + champagne gold prong border
      cCtx.strokeStyle = '#C8F0E2';
      cCtx.lineWidth = 3.5;
      cCtx.beginPath();
      cCtx.moveTo(cx - 136, cy - 16);
      cCtx.lineTo(cx + 136, cy - 16);
      cCtx.moveTo(cx - 82, cy - 84);
      cCtx.lineTo(cx - 54, cy - 16);
      cCtx.lineTo(cx, cy + 118);
      cCtx.moveTo(cx + 82, cy - 84);
      cCtx.lineTo(cx + 54, cy - 16);
      cCtx.lineTo(cx, cy + 118);
      cCtx.stroke();

      traceGem(cCtx);
      cCtx.strokeStyle = '#E6B23C';
      cCtx.lineWidth = 6;
      cCtx.stroke();
      cCtx.restore();

      fillPbrMask(traceGem, '#EAEAEA', '#1C1C1C', '#404040');
      break;
    }

    case 'crown': {
      const traceCrown = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        ctx.moveTo(cx - 122, cy + 56);
        ctx.lineTo(cx - 102, cy - 66);
        ctx.lineTo(cx - 42, cy - 6);
        ctx.lineTo(cx, cy - 92);
        ctx.lineTo(cx + 42, cy - 6);
        ctx.lineTo(cx + 102, cy - 66);
        ctx.lineTo(cx + 122, cy + 56);
        ctx.closePath();
      };
      const crownGrad = cCtx.createLinearGradient(cx - 120, cy - 90, cx + 120, cy + 90);
      crownGrad.addColorStop(0, '#FFF1BA');
      crownGrad.addColorStop(0.45, '#E6B23C');
      crownGrad.addColorStop(1, '#A67213');

      cCtx.save();
      traceCrown(cCtx);
      cCtx.fillStyle = crownGrad;
      cCtx.fill();
      cCtx.strokeStyle = '#FFF3C4';
      cCtx.lineWidth = 5;
      cCtx.lineJoin = 'round';
      cCtx.stroke();

      // Base sovereign band
      drawRoundedRect(cCtx, cx - 124, cy + 64, 248, 36, 12);
      cCtx.fillStyle = '#C99220';
      cCtx.fill();
      cCtx.strokeStyle = '#FFE799';
      cCtx.lineWidth = 4;
      cCtx.stroke();

      // Finial pearls + center crimson cabochon
      for (const [px, py, r] of [
        [cx, cy - 98, 13],
        [cx - 104, cy - 72, 10],
        [cx + 104, cy - 72, 10],
      ] as const) {
        cCtx.beginPath();
        cCtx.arc(px, py, r, 0, TWO_PI);
        cCtx.fillStyle = '#F4F5F7';
        cCtx.fill();
      }
      cCtx.beginPath();
      cCtx.arc(cx, cy + 16, 16, 0, TWO_PI);
      cCtx.fillStyle = '#A31E2D';
      cCtx.fill();
      cCtx.strokeStyle = '#FFE8A3';
      cCtx.lineWidth = 3;
      cCtx.stroke();
      cCtx.restore();

      fillPbrMask(traceCrown, '#F2F2F2', '#262626', '#F8F8F8');
      fillPbrMask(
        (ctx) => drawRoundedRect(ctx, cx - 124, cy + 64, 248, 36, 12),
        '#EAEAEA',
        '#2C2C2C',
        '#F5F5F5',
      );
      break;
    }

    case 'bar': {
      // Minted Swiss Gold Bullion Bar
      const traceOuter = (ctx: CanvasRenderingContext2D) =>
        drawRoundedRect(ctx, cx - 146, cy - 74, 292, 148, 20);
      const barGrad = cCtx.createLinearGradient(cx - 146, cy - 74, cx + 146, cy + 74);
      barGrad.addColorStop(0, '#FFF1BD');
      barGrad.addColorStop(0.28, '#E6B23C');
      barGrad.addColorStop(0.7, '#B87F18');
      barGrad.addColorStop(1, '#F2C65E');

      cCtx.save();
      traceOuter(cCtx);
      cCtx.fillStyle = barGrad;
      cCtx.fill();
      cCtx.strokeStyle = '#FFF3C8';
      cCtx.lineWidth = 5;
      cCtx.stroke();

      // Recessed inner bullion stamp plate
      drawRoundedRect(cCtx, cx - 122, cy - 52, 244, 104, 12);
      cCtx.fillStyle = '#1B160D';
      cCtx.fill();
      cCtx.strokeStyle = '#E6B23C';
      cCtx.lineWidth = 4;
      cCtx.stroke();

      cCtx.fillStyle = '#F2C24E';
      cCtx.font = '700 66px "Space Grotesk", ui-sans-serif, sans-serif';
      cCtx.textAlign = 'center';
      cCtx.textBaseline = 'middle';
      cCtx.fillText('BAR', cx, cy - 6);

      cCtx.fillStyle = '#C99B3C';
      cCtx.font = '600 20px "IBM Plex Mono", ui-monospace, monospace';
      cCtx.fillText('999.9 FINE', cx, cy + 34);
      cCtx.restore();

      fillPbrMask(traceOuter, '#ECECEC', '#262626', '#FAFAFA');
      fillPbrMask(
        (ctx) => drawRoundedRect(ctx, cx - 122, cy - 52, 244, 104, 12),
        '#9A9A9A',
        '#444444',
        '#D0D0D0',
      );
      break;
    }

    case 'bell': {
      const traceBell = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 104);
        ctx.bezierCurveTo(cx + 76, cy - 104, cx + 96, cy - 42, cx + 98, cy + 28);
        ctx.lineTo(cx + 124, cy + 68);
        ctx.lineTo(cx - 124, cy + 68);
        ctx.lineTo(cx - 98, cy + 28);
        ctx.bezierCurveTo(cx - 96, cy - 42, cx - 76, cy - 104, cx, cy - 104);
        ctx.closePath();
      };
      const bellGrad = cCtx.createLinearGradient(cx - 110, cy - 90, cx + 115, cy + 80);
      bellGrad.addColorStop(0, '#FFF1BE');
      bellGrad.addColorStop(0.32, '#E8B74A');
      bellGrad.addColorStop(0.7, '#B57D17');
      bellGrad.addColorStop(1, '#F3CA68');

      cCtx.save();
      // Top loop ring
      cCtx.beginPath();
      cCtx.arc(cx, cy - 110, 16, 0, TWO_PI);
      cCtx.strokeStyle = '#E6B23C';
      cCtx.lineWidth = 8;
      cCtx.stroke();

      traceBell(cCtx);
      cCtx.fillStyle = bellGrad;
      cCtx.fill();
      cCtx.strokeStyle = '#FFF2C2';
      cCtx.lineWidth = 4.5;
      cCtx.stroke();

      // Horizontal machined rim band
      cCtx.beginPath();
      cCtx.moveTo(cx - 104, cy + 44);
      cCtx.lineTo(cx + 104, cy + 44);
      cCtx.strokeStyle = 'rgba(255, 248, 220, 0.55)';
      cCtx.lineWidth = 6;
      cCtx.stroke();

      // Brass clapper ball
      cCtx.beginPath();
      cCtx.arc(cx, cy + 92, 24, 0, TWO_PI);
      cCtx.fillStyle = '#E6B23C';
      cCtx.fill();
      cCtx.strokeStyle = '#FFF0BA';
      cCtx.lineWidth = 3.5;
      cCtx.stroke();
      cCtx.restore();

      fillPbrMask(traceBell, '#F0F0F0', '#242424', '#F8F8F8');
      fillPbrMask(
        (ctx) => {
          ctx.beginPath();
          ctx.arc(cx, cy + 92, 24, 0, TWO_PI);
        },
        '#E8E8E8',
        '#242424',
        '#F8F8F8',
      );
      break;
    }

    case 'spade': {
      const traceSpade = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 116);
        ctx.bezierCurveTo(cx + 68, cy - 52, cx + 114, cy - 6, cx + 114, cy + 36);
        ctx.bezierCurveTo(cx + 114, cy + 78, cx + 80, cy + 98, cx + 46, cy + 98);
        ctx.bezierCurveTo(cx + 26, cy + 98, cx + 14, cy + 86, cx + 8, cy + 74);
        ctx.bezierCurveTo(cx + 12, cy + 96, cx + 26, cy + 112, cx + 48, cy + 122);
        ctx.lineTo(cx - 48, cy + 122);
        ctx.bezierCurveTo(cx - 26, cy + 112, cx - 12, cy + 96, cx - 8, cy + 74);
        ctx.bezierCurveTo(cx - 14, cy + 86, cx - 26, cy + 98, cx - 46, cy + 98);
        ctx.bezierCurveTo(cx - 80, cy + 98, cx - 114, cy + 78, cx - 114, cy + 36);
        ctx.bezierCurveTo(cx - 114, cy - 6, cx - 68, cy - 52, cx, cy - 116);
        ctx.closePath();
      };
      const spadeGrad = cCtx.createLinearGradient(cx - 90, cy - 110, cx + 95, cy + 120);
      spadeGrad.addColorStop(0, '#363E4F');
      spadeGrad.addColorStop(0.5, '#1D222E');
      spadeGrad.addColorStop(1, '#0F1219');

      cCtx.save();
      traceSpade(cCtx);
      cCtx.fillStyle = spadeGrad;
      cCtx.fill();
      cCtx.strokeStyle = '#E6ECF5';
      cCtx.lineWidth = 8;
      cCtx.stroke();

      // Subtle inner gold filigree line
      cCtx.beginPath();
      cCtx.moveTo(cx, cy - 64);
      cCtx.lineTo(cx, cy + 44);
      cCtx.strokeStyle = 'rgba(230, 178, 60, 0.55)';
      cCtx.lineWidth = 4;
      cCtx.stroke();
      cCtx.restore();

      fillPbrMask(traceSpade, '#E2E2E2', '#2E2E2E', '#DCDCDC');
      break;
    }

    case 'lemon': {
      // Sculpted luxury golden-citrine lemon with sage leaf
      const traceLemon = (ctx: CanvasRenderingContext2D) => {
        ctx.save();
        ctx.translate(cx, cy + 10);
        ctx.rotate(-0.28);
        ctx.beginPath();
        ctx.moveTo(-124, 0);
        ctx.bezierCurveTo(-110, -78, -56, -90, 0, -90);
        ctx.bezierCurveTo(56, -90, 110, -78, 124, 0);
        ctx.bezierCurveTo(110, 78, 56, 90, 0, 90);
        ctx.bezierCurveTo(-56, 90, -110, 78, -124, 0);
        ctx.closePath();
        ctx.restore();
      };

      const lemonGrad = cCtx.createRadialGradient(cx - 28, cy - 22, 12, cx, cy + 12, 132);
      lemonGrad.addColorStop(0, '#FBE27E');
      lemonGrad.addColorStop(0.42, '#DEAF2B');
      lemonGrad.addColorStop(0.8, '#A87D12');
      lemonGrad.addColorStop(1, '#6E4F07');

      cCtx.save();
      // Muted botanical sage leaf & stem
      cCtx.beginPath();
      cCtx.moveTo(cx + 22, cy - 68);
      cCtx.quadraticCurveTo(cx + 68, cy - 118, cx + 106, cy - 88);
      cCtx.quadraticCurveTo(cx + 76, cy - 48, cx + 22, cy - 68);
      cCtx.closePath();
      cCtx.fillStyle = '#3F734B';
      cCtx.fill();
      cCtx.strokeStyle = '#9BC2A2';
      cCtx.lineWidth = 4;
      cCtx.stroke();

      traceLemon(cCtx);
      cCtx.fillStyle = lemonGrad;
      cCtx.fill();
      cCtx.strokeStyle = '#E6B23C';
      cCtx.lineWidth = 5;
      cCtx.stroke();

      // Glossy enamel highlight arc
      cCtx.save();
      cCtx.translate(cx - 26, cy - 18);
      cCtx.rotate(-0.34);
      cCtx.beginPath();
      cCtx.ellipse(0, 0, 38, 12, 0, 0, TWO_PI);
      cCtx.fillStyle = 'rgba(255, 250, 224, 0.34)';
      cCtx.fill();
      cCtx.restore();
      cCtx.restore();

      fillPbrMask(traceLemon, '#EAEAEA', '#383838', '#222222');
      break;
    }

    case 'cherry': {
      // Twin glossy deep crimson enamel cherries with fine brushed-brass stems
      cCtx.save();
      // Brushed-gold arched stems
      cCtx.strokeStyle = '#D9A744';
      cCtx.lineWidth = 9;
      cCtx.lineCap = 'round';
      cCtx.lineJoin = 'round';
      cCtx.beginPath();
      cCtx.moveTo(cx - 58, cy + 36);
      cCtx.quadraticCurveTo(cx - 46, cy - 64, cx + 14, cy - 102);
      cCtx.quadraticCurveTo(cx + 36, cy - 44, cx + 56, cy + 44);
      cCtx.stroke();

      // Subtle botanical sage leaf at top junction
      cCtx.beginPath();
      cCtx.moveTo(cx + 14, cy - 98);
      cCtx.quadraticCurveTo(cx + 74, cy - 122, cx + 98, cy - 82);
      cCtx.quadraticCurveTo(cx + 56, cy - 60, cx + 14, cy - 98);
      cCtx.closePath();
      cCtx.fillStyle = '#4B7B56';
      cCtx.fill();
      cCtx.strokeStyle = '#95BE9D';
      cCtx.lineWidth = 3;
      cCtx.stroke();

      const drawBerry = (bx: number, by: number, rad: number) => {
        const g = cCtx.createRadialGradient(bx - rad * 0.32, by - rad * 0.32, 6, bx, by, rad);
        g.addColorStop(0, '#FF7A8F');
        g.addColorStop(0.28, '#CE203C');
        g.addColorStop(0.75, '#8E1126');
        g.addColorStop(1, '#4C0713');

        cCtx.beginPath();
        cCtx.arc(bx, by, rad, 0, TWO_PI);
        cCtx.fillStyle = g;
        cCtx.fill();
        cCtx.strokeStyle = '#F28A9B';
        cCtx.lineWidth = 4;
        cCtx.stroke();

        // Crisp porcelain specular reflection crescent
        cCtx.beginPath();
        cCtx.ellipse(bx - rad * 0.34, by - rad * 0.32, rad * 0.24, rad * 0.14, -0.55, 0, TWO_PI);
        cCtx.fillStyle = 'rgba(255, 255, 255, 0.62)';
        cCtx.fill();
      };

      drawBerry(cx - 58, cy + 44, 58);
      drawBerry(cx + 58, cy + 52, 58);
      cCtx.restore();

      fillPbrMask(
        (ctx) => {
          ctx.beginPath();
          ctx.arc(cx - 58, cy + 44, 59, 0, TWO_PI);
          ctx.moveTo(cx + 117, cy + 52);
          ctx.arc(cx + 58, cy + 52, 59, 0, TWO_PI);
        },
        '#F0F0F0',
        '#1E1E1E',
        '#1E1E1E',
      );
      break;
    }
  }

  // 3. Engraved micro-hallmark plaque label along lower rim
  const label = SYMBOL_LABELS[id];
  cCtx.save();
  cCtx.font = '700 24px "IBM Plex Mono", ui-monospace, monospace';
  cCtx.textAlign = 'center';
  cCtx.textBaseline = 'middle';
  cCtx.fillStyle = id === 'cipher7' || id === 'crown' || id === 'bar' ? '#E6B23C' : '#C5CCD9';
  cCtx.fillText(label, cx, y0 + S - 64);
  cCtx.restore();

  bCtx.save();
  bCtx.font = '700 24px "IBM Plex Mono", ui-monospace, monospace';
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';
  bCtx.fillStyle = '#B8B8B8';
  bCtx.fillText(label, cx, y0 + S - 64);
  bCtx.restore();
}

function buildDrumStripTextures(maxAnisotropy: number): DrumStripTextures {
  const W = 512;
  const H = 512 * SYMBOL_COUNT; // 4096
  const [cCan, cCtx] = createCanvas(W, H);
  const [bCan, bCtx] = createCanvas(W, H);
  const [rCan, rCtx] = createCanvas(W, H);
  const [mCan, mCtx] = createCanvas(W, H);

  SLOT_SYMBOL_ORDER.forEach((id, idx) => {
    drawSymbolCell(id, idx * 512, cCtx, bCtx, rCtx, mCtx);
  });

  const configure = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAnisotropy;
    return tex;
  };

  return {
    map: configure(cCan, true),
    bumpMap: configure(bCan, false),
    roughnessMap: configure(rCan, false),
    metalnessMap: configure(mCan, false),
  };
}

/** Subtle brushed dark-titanium grain for the horological slot bezel chassis */
function buildBrushedTitaniumTextures(maxAnisotropy: number): BrushedMetalTextures {
  const S = 512;
  const [cCan, cCtx] = createCanvas(S, S);
  const [rCan, rCtx] = createCanvas(S, S);
  const [bCan, bCtx] = createCanvas(S, S);

  cCtx.fillStyle = '#1C212C';
  cCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#626262'; // satin brushed titanium ~0.38 roughness
  rCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);

  for (let y = 0; y < S; y += 2) {
    const v = Math.sin(y * 0.41) * 0.5 + Math.cos(y * 1.17 + 0.8) * 0.5;
    const alpha = Math.abs(v) * 0.08;
    cCtx.fillStyle = v > 0 ? `rgba(210, 220, 238, ${alpha.toFixed(3)})` : `rgba(4, 6, 10, ${(alpha * 1.4).toFixed(3)})`;
    cCtx.fillRect(0, y, S, 1.5);

    rCtx.fillStyle = v > 0 ? `rgba(120, 120, 120, ${(alpha * 1.6).toFixed(3)})` : `rgba(42, 42, 42, ${(alpha * 1.6).toFixed(3)})`;
    rCtx.fillRect(0, y, S, 1.5);

    bCtx.fillStyle = v > 0 ? `rgba(255, 255, 255, ${(alpha * 0.9).toFixed(3)})` : `rgba(0, 0, 0, ${(alpha * 0.9).toFixed(3)})`;
    bCtx.fillRect(0, y, S, 1.5);
  }

  const wrap = (c: HTMLCanvasElement, isColor: boolean) => {
    const t = new THREE.CanvasTexture(c);
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(2, 2);
    t.anisotropy = maxAnisotropy;
    return t;
  };

  return {
    map: wrap(cCan, true),
    roughnessMap: wrap(rCan, false),
    bumpMap: wrap(bCan, false),
  };
}

function buildShadowTexture(): THREE.CanvasTexture {
  const S = 256;
  const [canvas, ctx] = createCanvas(S, S);
  const grad = ctx.createRadialGradient(S / 2, S / 2, S * 0.1, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.34)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Graceful 2D fallback when WebGL is unavailable, firing staggered lock & completion callbacks */
function SlotsStageFallback({
  targets,
  spinTrigger,
  turbo,
  spinning,
  winningReels,
  onReelLock,
  onSpinComplete,
}: {
  targets: [number, number, number];
  spinTrigger: number;
  turbo: boolean;
  spinning: boolean;
  winningReels: [boolean, boolean, boolean];
  onReelLock?: (reelIndex: 0 | 1 | 2) => void;
  onSpinComplete?: () => void;
}) {
  const lastTriggerRef = useRef<number>(spinTrigger);
  const lockRef = useRef(onReelLock);
  const doneRef = useRef(onSpinComplete);
  lockRef.current = onReelLock;
  doneRef.current = onSpinComplete;

  useEffect(() => {
    if (spinTrigger <= 0 || spinTrigger === lastTriggerRef.current) return;
    lastTriggerRef.current = spinTrigger;
    const d = turbo ? [360, 540, 720] : [760, 1140, 1520];
    const t0 = window.setTimeout(() => lockRef.current?.(0), d[0]);
    const t1 = window.setTimeout(() => lockRef.current?.(1), d[1]);
    const t2 = window.setTimeout(() => {
      lockRef.current?.(2);
      doneRef.current?.();
    }, d[2]);
    return () => {
      window.clearTimeout(t0);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [spinTrigger, turbo]);

  return (
    <div className="flex h-full w-full items-center justify-center">
      <div className="flex items-center gap-3 rounded-xl border border-white/[0.12] bg-[#12151B] p-4">
        {targets.map((symIdx, i) => {
          const id = SLOT_SYMBOL_ORDER[symIdx] ?? 'cipher7';
          const isWin = !spinning && winningReels[i];
          return (
            <div
              key={i}
              className={[
                'flex h-44 w-28 flex-col items-center justify-center rounded-lg border bg-[#0C0F16] transition-colors',
                isWin ? 'border-[#E6B23C]' : 'border-white/[0.1]',
              ].join(' ')}
            >
              <span className="font-display text-lg font-bold text-[#E6B23C]">
                {spinning ? '•••' : SYMBOL_LABELS[id]}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ThreeSlotsStage({
  targets,
  spinTrigger,
  turbo = false,
  spinning,
  winningReels = [false, false, false],
  onReelLock,
  onSpinComplete,
  className,
}: ThreeSlotsStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const onReelLockRef = useRef(onReelLock);
  const onSpinCompleteRef = useRef(onSpinComplete);
  onReelLockRef.current = onReelLock;
  onSpinCompleteRef.current = onSpinComplete;

  const animRef = useRef({
    currentRx: [
      canonicalRxForIndex(targets[0]),
      canonicalRxForIndex(targets[1]),
      canonicalRxForIndex(targets[2]),
    ] as [number, number, number],
    startRx: [
      canonicalRxForIndex(targets[0]),
      canonicalRxForIndex(targets[1]),
      canonicalRxForIndex(targets[2]),
    ] as [number, number, number],
    endRx: [
      canonicalRxForIndex(targets[0]),
      canonicalRxForIndex(targets[1]),
      canonicalRxForIndex(targets[2]),
    ] as [number, number, number],
    targets: [...targets] as [number, number, number],
    durations: [920, 1400, 1880] as [number, number, number],
    locked: [true, true, true] as [boolean, boolean, boolean],
    lockFlashAt: [-9999, -9999, -9999] as [number, number, number],
    isSpinning: false,
    spinStart: 0,
    lastTrigger: spinTrigger,
    winningReels: [...winningReels] as [boolean, boolean, boolean],
    winFlashStart: -9999,
    pointerX: 0,
    pointerY: 0,
    smoothPointerX: 0,
    smoothPointerY: 0,
  });

  // Sync winningReels & launch staggered 3-reel rotational spin when spinTrigger increments
  useEffect(() => {
    const s = animRef.current;
    const prevHadWin = s.winningReels[0] || s.winningReels[1] || s.winningReels[2];
    const nextHasWin = winningReels[0] || winningReels[1] || winningReels[2];
    s.winningReels = [winningReels[0], winningReels[1], winningReels[2]];
    if (nextHasWin && !prevHadWin) {
      s.winFlashStart = performance.now();
    }

    if (spinTrigger > 0 && spinTrigger !== s.lastTrigger) {
      s.lastTrigger = spinTrigger;
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      const extraTurns: [number, number, number] = reducedMotion
        ? [1, 1, 1]
        : turbo
          ? [2, 3, 4]
          : [4, 6, 8];
      const durations: [number, number, number] = reducedMotion
        ? [340, 460, 580]
        : turbo
          ? [480, 700, 920]
          : [920, 1400, 1880];

      for (let i = 0; i < 3; i += 1) {
        const cur = s.currentRx[i];
        const desired = canonicalRxForIndex(targets[i]);
        const curMod = ((cur % TWO_PI) + TWO_PI) % TWO_PI;
        const desiredMod = ((desired % TWO_PI) + TWO_PI) % TWO_PI;
        let delta = desiredMod - curMod;
        if (delta <= 0.001) delta += TWO_PI;

        s.startRx[i] = cur;
        s.endRx[i] = cur + extraTurns[i] * TWO_PI + delta;
        s.targets[i] = targets[i];
        s.durations[i] = durations[i];
        s.locked[i] = false;
      }

      s.spinStart = performance.now();
      s.isSpinning = true;
    }
  }, [spinTrigger, targets, turbo, winningReels]);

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
    renderer.toneMappingExposure = 1.16;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 40);
    const lookTarget = new THREE.Vector3(0, 0, 0.35);

    // PMREM RoomEnvironment studio reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.05;
    roomEnv.dispose();
    pmrem.dispose();

    // Swiss Horological Studio Lighting Rig (warm champagne key + cool titanium fill + gold rim + win specular light)
    const keyLight = new THREE.DirectionalLight(0xfff2d8, 2.65);
    keyLight.position.set(2.8, 4.6, 5.4);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xa4bad8, 0.9);
    fillLight.position.set(-4.2, 1.8, 4.2);
    scene.add(fillLight);

    const overheadRim = new THREE.PointLight(0xe6b23c, 4.2, 14, 1.5);
    overheadRim.position.set(0, 3.3, 2.2);
    scene.add(overheadRim);

    const winSpecularLight = new THREE.PointLight(0xffe08a, 0.0, 9, 1.6);
    winSpecularLight.position.set(0, 0.18, 3.1);
    scene.add(winSpecularLight);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const stripTex = buildDrumStripTextures(maxAnisotropy);
    const titaniumTex = buildBrushedTitaniumTextures(maxAnisotropy);
    const shadowTex = buildShadowTexture();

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

    // Shared PBR Material Kit
    const brushedTitaniumMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: titaniumTex.map,
        roughnessMap: titaniumTex.roughnessMap,
        bumpMap: titaniumTex.bumpMap,
        bumpScale: 0.012,
        roughness: 0.92,
        metalness: 0.84,
        envMapIntensity: 1.25,
      }),
    );

    const darkChassisMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0b0d13,
        roughness: 0.65,
        metalness: 0.45,
        envMapIntensity: 0.85,
      }),
    );

    const champagneBrassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        metalness: 0.95,
        roughness: 0.21,
        clearcoat: 0.35,
        clearcoatRoughness: 0.16,
        envMapIntensity: 1.48,
      }),
    );

    const satinBrassMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd4a036,
        metalness: 0.94,
        roughness: 0.27,
        envMapIntensity: 1.35,
      }),
    );

    const cabinetRoot = new THREE.Group();
    cabinetRoot.name = 'vaultThreeReelMachine';
    scene.add(cabinetRoot);

    // 1. Three Side-by-Side 3D Cylindrical Mechanical Slot Drums (CylinderGeometry × 3)
    const drumGeo = trackGeo(new THREE.CylinderGeometry(DRUM_R, DRUM_R, DRUM_W, 96, 1, true));
    drumGeo.rotateZ(-Math.PI / 2); // Align cylinder axis along X so rotation.x rolls front face downward
    // Remap UVs preserving exact CylinderGeometry seam: u = left->right across width, v = 1->0 around circumference
    const uvAttr = drumGeo.attributes.uv;
    for (let i = 0; i < uvAttr.count; i += 1) {
      const origU = uvAttr.getX(i);
      const origV = uvAttr.getY(i);
      uvAttr.setXY(i, origV, 1 - origU);
    }
    uvAttr.needsUpdate = true;

    const flangeRingGeo = trackGeo(new THREE.TorusGeometry(DRUM_R + 0.008, 0.018, 12, 72));
    flangeRingGeo.rotateY(Math.PI / 2);

    const capGeo = trackGeo(new THREE.CylinderGeometry(DRUM_R - 0.01, DRUM_R - 0.01, DRUM_W - 0.02, 48));
    capGeo.rotateZ(-Math.PI / 2);

    const reelPivots: THREE.Group[] = [];
    const reelMaterials: THREE.MeshStandardMaterial[] = [];

    for (let i = 0; i < 3; i += 1) {
      const pivot = new THREE.Group();
      pivot.position.set(REEL_X[i], 0, 0);
      pivot.rotation.x = animRef.current.currentRx[i];
      pivot.name = `slotDrumReel_${i}`;

      const reelMat = trackMat(
        new THREE.MeshStandardMaterial({
          map: stripTex.map,
          bumpMap: stripTex.bumpMap,
          bumpScale: 0.028,
          roughnessMap: stripTex.roughnessMap,
          roughness: 1.0,
          metalnessMap: stripTex.metalnessMap,
          metalness: 1.0,
          emissive: new THREE.Color(0xe6b23c),
          emissiveIntensity: 0,
          envMapIntensity: 1.32,
        }),
      );
      reelMaterials.push(reelMat);

      const drumMesh = new THREE.Mesh(drumGeo, reelMat);
      drumMesh.name = `slotDrumCylinder_${i}`;
      pivot.add(drumMesh);

      const innerCore = new THREE.Mesh(capGeo, darkChassisMat);
      pivot.add(innerCore);

      const leftFlange = new THREE.Mesh(flangeRingGeo, satinBrassMat);
      leftFlange.position.x = -DRUM_W / 2;
      const rightFlange = new THREE.Mesh(flangeRingGeo, satinBrassMat);
      rightFlange.position.x = DRUM_W / 2;
      pivot.add(leftFlange, rightFlange);

      cabinetRoot.add(pivot);
      reelPivots.push(pivot);
    }

    // 2. Dark Brushed-Titanium Outer Bezel Housing & Recessed Vault Chamber
    const topHoodGeo = trackGeo(new RoundedBoxGeometry(4.78, 0.46, 1.56, 3, 0.07));
    const topHood = new THREE.Mesh(topHoodGeo, brushedTitaniumMat);
    topHood.position.set(0, 1.24, 1.0);
    topHood.name = 'titaniumTopHood';
    cabinetRoot.add(topHood);

    const bottomSillGeo = trackGeo(new RoundedBoxGeometry(4.78, 0.46, 1.56, 3, 0.07));
    const bottomSill = new THREE.Mesh(bottomSillGeo, brushedTitaniumMat);
    bottomSill.position.set(0, -1.24, 1.0);
    bottomSill.name = 'titaniumBottomSill';
    cabinetRoot.add(bottomSill);

    const sideCheekGeo = trackGeo(new RoundedBoxGeometry(0.4, 2.94, 1.72, 3, 0.07));
    const leftCheek = new THREE.Mesh(sideCheekGeo, brushedTitaniumMat);
    leftCheek.position.set(-2.19, 0, 0.96);
    leftCheek.name = 'titaniumLeftCheek';
    const rightCheek = new THREE.Mesh(sideCheekGeo, brushedTitaniumMat);
    rightCheek.position.set(2.19, 0, 0.96);
    rightCheek.name = 'titaniumRightCheek';
    cabinetRoot.add(leftCheek, rightCheek);

    // Deep obsidian inner shadow vault backplate & upper/lower baffles
    const backPlateGeo = trackGeo(new THREE.BoxGeometry(4.56, 2.74, 0.14));
    const backPlate = new THREE.Mesh(backPlateGeo, darkChassisMat);
    backPlate.position.set(0, 0, -0.34);
    cabinetRoot.add(backPlate);

    // Front chamfered champagne-gold perimeter trim rails framing the 3-reel aperture
    const topTrimGeo = trackGeo(new THREE.BoxGeometry(4.14, 0.042, 0.05));
    const topTrim = new THREE.Mesh(topTrimGeo, champagneBrassMat);
    topTrim.position.set(0, 1.015, 1.76);
    const botTrim = new THREE.Mesh(topTrimGeo, champagneBrassMat);
    botTrim.position.set(0, -1.015, 1.76);

    const sideTrimGeo = trackGeo(new THREE.BoxGeometry(0.042, 2.07, 0.05));
    const leftTrim = new THREE.Mesh(sideTrimGeo, champagneBrassMat);
    leftTrim.position.set(-2.05, 0, 1.76);
    const rightTrim = new THREE.Mesh(sideTrimGeo, champagneBrassMat);
    rightTrim.position.set(2.05, 0, 1.76);
    cabinetRoot.add(topTrim, botTrim, leftTrim, rightTrim);

    // 8 Instanced Brushed-Brass Precision Chassis Bolts on Left & Right Titanium Cheeks
    const boltGeo = trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.04, 6));
    boltGeo.rotateX(Math.PI / 2);
    const boltInst = new THREE.InstancedMesh(boltGeo, satinBrassMat, 8);
    boltInst.name = 'chassisBrassBolts';
    const dummy = new THREE.Object3D();
    const boltYs = [1.22, 0.56, -0.56, -1.22];
    let bIdx = 0;
    for (const bx of [-2.22, 2.22]) {
      for (const by of boltYs) {
        dummy.position.set(bx, by, 1.81);
        dummy.rotation.set(0, 0, Math.PI / 6);
        dummy.updateMatrix();
        boltInst.setMatrixAt(bIdx, dummy.matrix);
        bIdx += 1;
      }
    }
    boltInst.instanceMatrix.needsUpdate = true;
    cabinetRoot.add(boltInst);

    // 3. Curved Brushed-Brass Divider Ribs between Drums (x = -0.68, +0.68)
    const ribArc = 1.54; // ~88° hugging front arc cleanly from top hood to bottom sill
    const ribGeo = trackGeo(new THREE.TorusGeometry(DRUM_R + 0.055, 0.036, 14, 40, ribArc));
    ribGeo.rotateZ(-ribArc / 2);
    ribGeo.rotateY(-Math.PI / 2); // Centered at (0, 0, +(DRUM_R + 0.055)) curving along YZ

    const ribNotchGeo = trackGeo(new RoundedBoxGeometry(0.11, 0.075, 0.09, 2, 0.015));

    for (const rx of [-0.68, 0.68]) {
      const rib = new THREE.Mesh(ribGeo, champagneBrassMat);
      rib.position.set(rx, 0, 0);
      rib.name = rx < 0 ? 'brassDividerRibLeft' : 'brassDividerRibRight';
      cabinetRoot.add(rib);

      // Horizontal center payline index collar on each divider rib
      const notch = new THREE.Mesh(ribNotchGeo, champagneBrassMat);
      notch.position.set(rx, 0, DRUM_R + 0.075);
      cabinetRoot.add(notch);
    }

    // 4. Horizontal Center Payline Markers (Sculpted Left/Right Brass Pointers + Fine Reticle Wire)
    const pointerShape = new THREE.Shape();
    pointerShape.moveTo(0, 0);
    pointerShape.lineTo(-0.22, 0.125);
    pointerShape.lineTo(-0.22, -0.125);
    pointerShape.closePath();

    const pointerGeo = trackGeo(
      new THREE.ExtrudeGeometry(pointerShape, {
        depth: 0.06,
        bevelEnabled: true,
        bevelThickness: 0.016,
        bevelSize: 0.014,
        bevelSegments: 2,
      }),
    );
    pointerGeo.center();

    const paylinePointerMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        metalness: 0.96,
        roughness: 0.18,
        emissive: new THREE.Color(0xe6b23c),
        emissiveIntensity: 0.05,
        clearcoat: 0.4,
        envMapIntensity: 1.5,
      }),
    );

    const leftPointer = new THREE.Mesh(pointerGeo, paylinePointerMat);
    leftPointer.position.set(-2.01, 0, 1.81);
    leftPointer.name = 'paylinePointerLeft';

    const rightPointer = new THREE.Mesh(pointerGeo, paylinePointerMat);
    rightPointer.rotation.z = Math.PI;
    rightPointer.position.set(2.01, 0, 1.81);
    rightPointer.name = 'paylinePointerRight';
    cabinetRoot.add(leftPointer, rightPointer);

    // Subtle hairline horizontal center payline filament spanning the 3 reels
    const paylineWireGeo = trackGeo(new THREE.BoxGeometry(3.86, 0.012, 0.012));
    const paylineWireMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe6b23c,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      }),
    );
    const paylineWire = new THREE.Mesh(paylineWireGeo, paylineWireMat);
    paylineWire.position.set(0, 0, DRUM_R + 0.13);
    paylineWire.name = 'centerPaylineFilament';
    cabinetRoot.add(paylineWire);

    // Soft grounding studio shadow underneath chassis
    const floorShadowGeo = trackGeo(new THREE.PlaneGeometry(6.4, 2.8));
    const floorShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
      }),
    );
    const floorShadow = new THREE.Mesh(floorShadowGeo, floorShadowMat);
    floorShadow.rotation.x = -Math.PI / 2;
    floorShadow.position.set(0, -1.62, 0.6);
    scene.add(floorShadow);

    // Responsive camera distance keeping full 4.78 x 2.94 bezel framed without clipping
    let baseCamZ = 6.95;
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);

      const aspect = w / h;
      camera.aspect = aspect;
      const tanHalfFov = Math.tan((34 * Math.PI) / 360);
      const frontZ = 1.84;
      const distV = 1.54 / (0.88 * tanHalfFov);
      const distH = 2.48 / (0.89 * Math.max(0.75, aspect) * tanHalfFov);
      baseCamZ = frontZ + Math.max(distV, distH);
      camera.position.set(0, 0.24, baseCamZ);
      camera.lookAt(lookTarget);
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
    const startClock = performance.now();
    let prevTime = startClock;

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      const elapsed = (now - startClock) / 1000;
      const reducedMotion = Boolean(reducedMotionQuery?.matches);
      const s = animRef.current;

      const pDamp = 1 - Math.exp(-dt * 6.5);
      s.smoothPointerX += (s.pointerX - s.smoothPointerX) * pDamp;
      s.smoothPointerY += (s.pointerY - s.smoothPointerY) * pDamp;

      // Update staggered mechanical drum rotational physics
      if (s.isSpinning) {
        const spinElapsed = now - s.spinStart;
        let allLocked = true;

        for (let i = 0; i < 3; i += 1) {
          if (s.locked[i]) continue;
          const t = Math.min(1, spinElapsed / s.durations[i]);
          if (t < 1) {
            allLocked = false;
            const ease = 1 - Math.pow(1 - t, 3.25);
            // Crisp mechanical detent micro-overshoot as drum seats into stop notch
            const detentOvershoot =
              !reducedMotion && t > 0.87
                ? Math.sin(((t - 0.87) / 0.13) * Math.PI) * 0.085
                : 0;
            s.currentRx[i] =
              s.startRx[i] + (s.endRx[i] - s.startRx[i]) * ease + detentOvershoot;
          } else {
            s.currentRx[i] = canonicalRxForIndex(s.targets[i]);
            s.locked[i] = true;
            s.lockFlashAt[i] = now;
            onReelLockRef.current?.(i as 0 | 1 | 2);
          }
        }

        if (allLocked) {
          s.isSpinning = false;
          onSpinCompleteRef.current?.();
        }
      }

      // Apply drum rotations & subtle lock/win specular feedback
      const hasWin = !s.isSpinning && (s.winningReels[0] || s.winningReels[1] || s.winningReels[2]);
      const winAge = (now - s.winFlashStart) / 1000;
      const winFlashEnvelope =
        hasWin && winAge >= 0 && winAge < 1.35
          ? Math.sin((winAge / 1.35) * Math.PI) * Math.exp(-winAge * 0.9)
          : 0;

      for (let i = 0; i < 3; i += 1) {
        reelPivots[i].rotation.x = s.currentRx[i];

        // Brief tactile brass detent glint right as each reel clicks into lock
        const lockAge = (now - s.lockFlashAt[i]) / 1000;
        const lockGlint = lockAge >= 0 && lockAge < 0.24 ? (1 - lockAge / 0.24) * 0.11 : 0;

        // Restrained warm champagne-gold specular sheen on winning reels
        const isWinningReel = hasWin && s.winningReels[i];
        const targetEmissive = isWinningReel
          ? 0.08 + winFlashEnvelope * 0.24 + Math.sin(elapsed * 3.8) * 0.025
          : lockGlint;
        reelMaterials[i].emissiveIntensity +=
          (targetEmissive - reelMaterials[i].emissiveIntensity) * (1 - Math.exp(-dt * 12));
      }

      // Payline markers & winning specular studio light pulse
      const targetWireOpacity = hasWin ? 0.72 + winFlashEnvelope * 0.25 : s.isSpinning ? 0.14 : 0.24;
      paylineWireMat.opacity += (targetWireOpacity - paylineWireMat.opacity) * (1 - Math.exp(-dt * 10));

      const targetPointerEmissive = hasWin ? 0.28 + winFlashEnvelope * 0.35 : 0.05;
      paylinePointerMat.emissiveIntensity +=
        (targetPointerEmissive - paylinePointerMat.emissiveIntensity) * (1 - Math.exp(-dt * 10));

      const targetWinLight = hasWin ? 1.8 + winFlashEnvelope * 5.2 : 0;
      winSpecularLight.intensity +=
        (targetWinLight - winSpecularLight.intensity) * (1 - Math.exp(-dt * 9));

      // Subtle camera hover parallax showcasing cylindrical depth & curved brass divider ribs
      const parX = reducedMotion ? 0 : s.smoothPointerX * 0.38;
      const parY = reducedMotion ? 0 : -s.smoothPointerY * 0.18;
      const idleBreath = reducedMotion || s.isSpinning ? 0 : Math.sin(elapsed * 1.1) * 0.03;
      camera.position.set(parX, 0.24 + parY + idleBreath, baseCamZ);
      camera.lookAt(lookTarget);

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

      stripTex.map.dispose();
      stripTex.bumpMap.dispose();
      stripTex.roughnessMap.dispose();
      stripTex.metalnessMap.dispose();

      titaniumTex.map.dispose();
      titaniumTex.roughnessMap.dispose();
      titaniumTex.bumpMap.dispose();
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
        <SlotsStageFallback
          targets={targets}
          spinTrigger={spinTrigger}
          turbo={turbo}
          spinning={spinning}
          winningReels={winningReels}
          onReelLock={onReelLock}
          onSpinComplete={onSpinComplete}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      aria-label="Interactive 3D Brushed-Brass and Titanium 3-Reel Mechanical Slot Machine"
      className={['relative select-none overflow-hidden', className ?? ''].join(' ')}
    />
  );
}

export default ThreeSlotsStage;
