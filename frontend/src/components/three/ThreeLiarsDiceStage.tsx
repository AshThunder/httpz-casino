import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type LiarsStagePhase = 'idle' | 'player-turn' | 'opponent-turn' | 'revealed';

export interface ThreeLiarsDiceStageProps {
  /** Current Liar's Dice round lifecycle phase */
  phase: LiarsStagePhase;
  /** Player's 5 rolled die faces (1..6) */
  playerDice: readonly number[];
  /** Opponent's 5 rolled die faces (1..6) */
  opponentDice: readonly number[];
  /** Whether Player's leather cup is currently lifted to peek at Seat 1 dice */
  cupPeeking: boolean;
  /** Incrementing trigger (> 0) launching a synchronized two-cup shake and roll */
  rollTrigger: number;
  /** Incrementing trigger (> 0) giving Opponent's sealed cup a tactile raise rattle */
  opponentRattleTrigger: number;
  /** Face value (1..6) challenged at showdown (highlights exact matches across all 10 dice) */
  challengedFace: number | null;
  /** Optional settled showdown outcome cue for subtle lighting modulation */
  outcome?: 'win' | 'loss' | null;
  /** Optional click callback on the Player's 3D leather cup to toggle Shield / Peek */
  onTogglePeek?: () => void;
  /** Optional wrapper className */
  className?: string;
}

const DIE_SIZE = 0.46;
const DIE_HALF = DIE_SIZE / 2;
const FACE_TEX_SIZE = 256;

// Sculpted octagonal dice tray dimensions (XZ world coordinates, baize bed at y = 0)
const TRAY_INNER_W = 3.5;
const TRAY_INNER_D = 2.3;
const TRAY_INNER_CHAMFER = 0.74;
const TRAY_OUTER_W = 3.88;
const TRAY_OUTER_D = 2.68;
const TRAY_OUTER_CHAMFER = 0.9;
const TRAY_WALL_H = 0.34;

// Sculpted tapered leather dice cup dimensions (open mouth at local y = 0, closed cap at y = CUP_H)
const CUP_H = 1.22;
const CUP_MOUTH_R = 0.805;
const CUP_BASE_R = 0.58;
const CUP_TAPER_ALPHA = Math.atan2(CUP_MOUTH_R - CUP_BASE_R, CUP_H);

const SEAT_OPP_Z = -0.96;
const SEAT_PLR_Z = 0.96;
const DIE_SLOTS_X: readonly number[] = [-1.24, -0.62, 0, 0.62, 1.24];

// Subtle organic per-die offsets so dice read as hand-cast on baize while staying effortlessly scannable
const OPP_Z_JITTER: readonly number[] = [-0.04, 0.05, -0.02, 0.04, -0.05];
const PLR_Z_JITTER: readonly number[] = [0.04, -0.05, 0.03, -0.04, 0.05];
const OPP_YAW_OFFSETS: readonly number[] = [-0.11, 0.09, -0.04, 0.12, -0.08];
const PLR_YAW_OFFSETS: readonly number[] = [0.08, -0.12, 0.05, -0.09, 0.11];

// Compact under-cup cluster positions (r <= 0.30, strictly hidden inside opaque cup cavity)
const SEALED_CLUSTER: readonly [number, number][] = [
  [-0.24, -0.18],
  [0.24, -0.18],
  [0.0, 0.0],
  [-0.22, 0.2],
  [0.22, 0.2],
];

// Standard casino die face indices matching RoundedBoxGeometry material groups:
// 0: +X (3), 1: -X (4), 2: +Y (5), 3: -Y (2), 4: +Z (6), 5: -Z (1)
const GROUP_PIPS: readonly [number, number, number, number, number, number] = [3, 4, 5, 2, 6, 1];

// Normalized pip coordinates in [0..1] for values 1..6
const PIP_LAYOUTS: Record<number, readonly [number, number][]> = {
  1: [[0.5, 0.5]],
  2: [
    [0.28, 0.28],
    [0.72, 0.72],
  ],
  3: [
    [0.27, 0.27],
    [0.5, 0.5],
    [0.73, 0.73],
  ],
  4: [
    [0.28, 0.28],
    [0.72, 0.28],
    [0.28, 0.72],
    [0.72, 0.72],
  ],
  5: [
    [0.27, 0.27],
    [0.73, 0.27],
    [0.5, 0.5],
    [0.27, 0.73],
    [0.73, 0.73],
  ],
  6: [
    [0.28, 0.24],
    [0.72, 0.24],
    [0.28, 0.5],
    [0.72, 0.5],
    [0.28, 0.76],
    [0.72, 0.76],
  ],
};

// Exact local Euler angles bringing each face normal directly onto +Y (straight up toward viewer):
// Face 1 (-Z): +PI/2 around X -> (0, +1, 0)
// Face 2 (-Y): +PI   around X -> (0, +1, 0)
// Face 3 (+X): +PI/2 around Z -> (0, +1, 0)
// Face 4 (-X): -PI/2 around Z -> (0, +1, 0)
// Face 5 (+Y): identity       -> (0, +1, 0)
// Face 6 (+Z): -PI/2 around X -> (0, +1, 0)
const FACE_UP_QUATERNIONS: Record<number, THREE.Quaternion> = {
  1: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)),
  2: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)),
  3: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)),
  4: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2)),
  5: new THREE.Quaternion().identity(),
  6: new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
};

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const IDENTITY_QUAT = new THREE.Quaternion();

function clampDieFace(val: number | undefined): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 1;
  const rounded = Math.round(val);
  return Math.max(1, Math.min(6, rounded));
}

function buildTargetDieQuat(face: number, yawOffset: number, out: THREE.Quaternion): THREE.Quaternion {
  const base = FACE_UP_QUATERNIONS[clampDieFace(face)] ?? FACE_UP_QUATERNIONS[1];
  out.setFromAxisAngle(UP_AXIS, yawOffset).multiply(base);
  return out;
}

/**
 * Compute exact resting pose for a tapered leather dice cup lying flush on the emerald baize (y = 0),
 * with its open brushed-brass rim & crimson felt interior angled toward horizontal unit vector (mouthDirX, mouthDirZ).
 */
function computeRestingCupPose(
  midX: number,
  midZ: number,
  mouthDirX: number,
  mouthDirZ: number,
): { pos: THREE.Vector3; quat: THREE.Quaternion } {
  const len = Math.hypot(mouthDirX, mouthDirZ) || 1;
  const ux = mouthDirX / len;
  const uz = mouthDirZ / len;
  const cosA = Math.cos(CUP_TAPER_ALPHA);
  const sinA = Math.sin(CUP_TAPER_ALPHA);

  const cupUp = new THREE.Vector3(-ux * cosA, -sinA, -uz * cosA).normalize();
  const localX = new THREE.Vector3(-uz, 0, ux).normalize();
  const localZ = new THREE.Vector3().crossVectors(localX, cupUp).normalize();

  const basis = new THREE.Matrix4().makeBasis(localX, cupUp, localZ);
  const quat = new THREE.Quaternion().setFromRotationMatrix(basis);

  const pos = new THREE.Vector3(
    midX + (CUP_H * 0.5) * ux * cosA,
    CUP_MOUTH_R * cosA + 0.005,
    midZ + (CUP_H * 0.5) * uz * cosA,
  );

  return { pos, quat };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

/** Build CCW 2D octagon vertices in shape XY (which map to XZ via rotateX(-PI/2): x -> x, y -> -z) */
function getOctagonPoints(halfW: number, halfD: number, chamfer: number): [number, number][] {
  return [
    [-halfW + chamfer, -halfD],
    [halfW - chamfer, -halfD],
    [halfW, -halfD + chamfer],
    [halfW, halfD - chamfer],
    [halfW - chamfer, halfD],
    [-halfW + chamfer, halfD],
    [-halfW, halfD - chamfer],
    [-halfW, -halfD + chamfer],
  ];
}

function buildOctagonShape(halfW: number, halfD: number, chamfer: number): THREE.Shape {
  const pts = getOctagonPoints(halfW, halfD, chamfer);
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();
  return shape;
}

function buildOctagonHolePath(halfW: number, halfD: number, chamfer: number): THREE.Path {
  const pts = getOctagonPoints(halfW, halfD, chamfer).reverse();
  const path = new THREE.Path();
  path.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) {
    path.lineTo(pts[i][0], pts[i][1]);
  }
  path.closePath();
  return path;
}

/** Procedural deep walnut / ebony burled wood texture pair for the octagonal dice tray */
function buildWalnutTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const S = 512;
  const [cCan, cCtx] = createCanvas(S, S);
  const [bCan, bCtx] = createCanvas(S, S);

  const baseGrad = cCtx.createLinearGradient(0, 0, S, S);
  baseGrad.addColorStop(0, '#221814');
  baseGrad.addColorStop(0.32, '#2B1D17');
  baseGrad.addColorStop(0.65, '#1D1410');
  baseGrad.addColorStop(1, '#261A15');
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, S, S);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);

  for (let y = 0; y < S; y += 2) {
    const g =
      Math.sin(y * 0.065) * 0.5 +
      Math.sin(y * 0.19 + 1.1) * 0.3 +
      Math.cos(y * 0.47 + 0.4) * 0.2;
    if (g > 0) {
      cCtx.fillStyle = `rgba(92, 58, 41, ${(g * 0.18).toFixed(3)})`;
      cCtx.fillRect(0, y, S, 2);
      bCtx.fillStyle = `rgba(215, 215, 215, ${(g * 0.22).toFixed(3)})`;
      bCtx.fillRect(0, y, S, 2);
    } else {
      cCtx.fillStyle = `rgba(11, 7, 5, ${(-g * 0.28).toFixed(3)})`;
      cCtx.fillRect(0, y, S, 2);
      bCtx.fillStyle = `rgba(25, 25, 25, ${(-g * 0.24).toFixed(3)})`;
      bCtx.fillRect(0, y, S, 2);
    }
  }

  for (let i = 0; i < 34; i += 1) {
    const y0 = (i / 34) * S;
    cCtx.beginPath();
    for (let x = 0; x <= S; x += 16) {
      const yy = y0 + Math.sin((x / S) * Math.PI * 2 + i * 0.65) * 7;
      if (x === 0) cCtx.moveTo(x, yy);
      else cCtx.lineTo(x, yy);
    }
    cCtx.strokeStyle = i % 2 === 0 ? 'rgba(115, 74, 48, 0.11)' : 'rgba(10, 6, 4, 0.22)';
    cCtx.lineWidth = 2.2;
    cCtx.stroke();
  }

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(0.35, 0.35);
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(0.35, 0.35);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, bumpMap };
}

/** Procedural deep emerald-slate Monte Carlo baize felt with inlaid gold seat medallions */
function buildBaizeTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const W = 1024;
  const H = 768;
  const [cCan, cCtx] = createCanvas(W, H);
  const [bCan, bCtx] = createCanvas(W, H);

  // Rich emerald-slate velvet gradient (#0F2D24 centerpiece)
  const rad = cCtx.createRadialGradient(W * 0.5, H * 0.48, 30, W * 0.5, H * 0.5, W * 0.56);
  rad.addColorStop(0, '#143B2F');
  rad.addColorStop(0.45, '#0F2D24');
  rad.addColorStop(0.84, '#0A201A');
  rad.addColorStop(1, '#061511');
  cCtx.fillStyle = rad;
  cCtx.fillRect(0, 0, W, H);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);

  // Crisp deterministic woven wool-baize micro-grain
  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const cImg = cCtx.getImageData(0, 0, W, H);
  const bImg = bCtx.getImageData(0, 0, W, H);
  const cData = cImg.data;
  const bData = bImg.data;

  for (let i = 0; i < cData.length; i += 4) {
    const n = (rand() - 0.5) * 14;
    cData[i] = Math.max(0, Math.min(255, cData[i] + n * 0.65));
    cData[i + 1] = Math.max(0, Math.min(255, cData[i + 1] + n));
    cData[i + 2] = Math.max(0, Math.min(255, cData[i + 2] + n * 0.8));

    const bv = Math.max(0, Math.min(255, 128 + n * 3.1));
    bData[i] = bv;
    bData[i + 1] = bv;
    bData[i + 2] = bv;
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Helper mapping world (x, z) directly onto baize texture pixels
  const toPxX = (wx: number) => ((wx + TRAY_INNER_W) / (2 * TRAY_INNER_W)) * W;
  const toPxY = (wz: number) => ((wz + TRAY_INNER_D) / (2 * TRAY_INNER_D)) * H;
  const pxPerUnitX = W / (2 * TRAY_INNER_W);
  const pxPerUnitZ = H / (2 * TRAY_INNER_D);

  // Subtle champagne-gold octagonal double-hairline inlay inside the tray walls
  const drawOctagonBorder = (inset: number, alpha: number, lw: number) => {
    const pts = getOctagonPoints(
      TRAY_INNER_W - inset,
      TRAY_INNER_D - inset,
      Math.max(0.2, TRAY_INNER_CHAMFER - inset * 0.6),
    );
    cCtx.beginPath();
    cCtx.moveTo(toPxX(pts[0][0]), toPxY(-pts[0][1]));
    for (let i = 1; i < pts.length; i += 1) {
      cCtx.lineTo(toPxX(pts[i][0]), toPxY(-pts[i][1]));
    }
    cCtx.closePath();
    cCtx.strokeStyle = `rgba(230, 178, 60, ${alpha})`;
    cCtx.lineWidth = lw;
    cCtx.stroke();
  };
  drawOctagonBorder(0.11, 0.34, 2.2);
  drawOctagonBorder(0.18, 0.16, 1.3);

  // Center table divider rule (z = 0) with Swiss luxury diamond compass medallion
  const midY = toPxY(0);
  const midX = toPxX(0);
  const leftX = toPxX(-TRAY_INNER_W + 0.35);
  const rightX = toPxX(TRAY_INNER_W - 0.35);

  cCtx.strokeStyle = 'rgba(230, 178, 60, 0.28)';
  cCtx.lineWidth = 1.8;
  cCtx.beginPath();
  cCtx.moveTo(leftX, midY);
  cCtx.lineTo(midX - 38, midY);
  cCtx.moveTo(midX + 38, midY);
  cCtx.lineTo(rightX, midY);
  cCtx.stroke();

  // Center diamond ornament
  cCtx.save();
  cCtx.translate(midX, midY);
  cCtx.strokeStyle = 'rgba(230, 178, 60, 0.42)';
  cCtx.lineWidth = 1.8;
  cCtx.beginPath();
  cCtx.moveTo(0, -18);
  cCtx.lineTo(24, 0);
  cCtx.lineTo(0, 18);
  cCtx.lineTo(-24, 0);
  cCtx.closePath();
  cCtx.stroke();

  cCtx.fillStyle = 'rgba(230, 178, 60, 0.25)';
  cCtx.beginPath();
  cCtx.moveTo(0, -8);
  cCtx.lineTo(11, 0);
  cCtx.lineTo(0, 8);
  cCtx.lineTo(-11, 0);
  cCtx.closePath();
  cCtx.fill();
  cCtx.restore();

  // Crisp gold seat-cup placement rings at exact world coordinates (0, ±0.96)
  for (const seatZ of [SEAT_OPP_Z, SEAT_PLR_Z]) {
    const cx = toPxX(0);
    const cy = toPxY(seatZ);
    const rx = (CUP_MOUTH_R + 0.06) * pxPerUnitX;
    const ry = (CUP_MOUTH_R + 0.06) * pxPerUnitZ;

    cCtx.save();
    cCtx.strokeStyle = 'rgba(230, 178, 60, 0.24)';
    cCtx.lineWidth = 1.8;
    cCtx.beginPath();
    cCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    cCtx.stroke();

    cCtx.strokeStyle = 'rgba(230, 178, 60, 0.12)';
    cCtx.setLineDash([7, 7]);
    cCtx.lineWidth = 1.3;
    cCtx.beginPath();
    cCtx.ellipse(cx, cy, rx * 0.87, ry * 0.87, 0, 0, Math.PI * 2);
    cCtx.stroke();
    cCtx.restore();
  }

  // Subtle architectural diegetic baize watermarks
  cCtx.save();
  cCtx.font = '600 18px "IBM Plex Mono", ui-monospace, monospace';
  cCtx.textAlign = 'center';
  cCtx.textBaseline = 'middle';
  cCtx.fillStyle = 'rgba(230, 178, 60, 0.24)';
  cCtx.fillText('SEAT II  ·  SEALED CUP', midX, toPxY(-1.88));
  cCtx.fillText('SEAT I  ·  YOUR DICE', midX, toPxY(1.88));
  cCtx.restore();

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, bumpMap };
}

/** Procedural pebbled espresso stitched-leather PBR texture set shared across both dice cups */
function buildLeatherTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const S = 512;
  const [cCan, cCtx] = createCanvas(S, S);
  const [bCan, bCtx] = createCanvas(S, S);
  const [rCan, rCtx] = createCanvas(S, S);

  cCtx.fillStyle = '#2A1B16';
  cCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#505050';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#B8B8B8'; // matte-satin grain base (~0.72)
  rCtx.fillRect(0, 0, S, S);

  // Organic pebbled leather grain cells
  let seed = 8813;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < 4200; i += 1) {
    const x = rand() * S;
    const y = rand() * S;
    const rx = 2.4 + rand() * 3.8;
    const ry = 2.0 + rand() * 3.2;
    const rot = rand() * Math.PI;
    const lum = rand();

    // Subtle tonal variation on pebbled crowns
    cCtx.save();
    cCtx.translate(x, y);
    cCtx.rotate(rot);
    cCtx.fillStyle = lum > 0.5 ? 'rgba(64, 42, 33, 0.42)' : 'rgba(18, 11, 9, 0.45)';
    cCtx.beginPath();
    cCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    cCtx.fill();
    cCtx.restore();

    // Embossed pebble bump dome
    bCtx.save();
    bCtx.translate(x, y);
    bCtx.rotate(rot);
    bCtx.fillStyle = `rgba(210, 210, 210, ${(0.28 + lum * 0.34).toFixed(2)})`;
    bCtx.beginPath();
    bCtx.ellipse(0, 0, rx * 0.85, ry * 0.85, 0, 0, Math.PI * 2);
    bCtx.fill();
    bCtx.restore();

    // Slightly smoother burnished pebble tops (~0.56 roughness) vs deeper creases
    rCtx.save();
    rCtx.translate(x, y);
    rCtx.rotate(rot);
    rCtx.fillStyle = 'rgba(135, 135, 135, 0.42)';
    rCtx.beginPath();
    rCtx.ellipse(0, 0, rx * 0.78, ry * 0.78, 0, 0, Math.PI * 2);
    rCtx.fill();
    rCtx.restore();
  }

  // Signature twin champagne-gold saddle-stitched leather collar seams
  for (const sy of [Math.round(S * 0.16), Math.round(S * 0.82)]) {
    // Indented stitch groove
    cCtx.fillStyle = 'rgba(12, 7, 5, 0.55)';
    cCtx.fillRect(0, sy - 3, S, 6);
    bCtx.fillStyle = '#202020';
    bCtx.fillRect(0, sy - 3, S, 6);

    // Individual waxed champagne-gold stitch threads
    for (let x = 6; x < S; x += 18) {
      cCtx.fillStyle = '#D9A73B';
      cCtx.fillRect(x, sy - 1.5, 10, 3);
      bCtx.fillStyle = '#F0F0F0';
      bCtx.fillRect(x, sy - 1.5, 10, 3);
      rCtx.fillStyle = '#686868';
      rCtx.fillRect(x, sy - 1.5, 10, 3);
    }
  }

  // Vertical back saddle-seam stitch
  const vx = Math.round(S * 0.5);
  cCtx.fillStyle = 'rgba(10, 6, 4, 0.55)';
  cCtx.fillRect(vx - 3, 0, 6, S);
  for (let y = 8; y < S; y += 16) {
    cCtx.fillStyle = '#C99630';
    cCtx.fillRect(vx - 1.5, y, 3, 9);
    bCtx.fillStyle = '#E8E8E8';
    bCtx.fillRect(vx - 1.5, y, 3, 9);
  }

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

/** Procedural beveled ivory-and-gold/crimson face textures for Player's 5 dice */
function buildIvoryDieFaceTextures(
  pips: number,
  maxAnisotropy: number,
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const S = FACE_TEX_SIZE;
  const H = S / 2;
  const [cCan, cCtx] = createCanvas(S, S);
  const [bCan, bCtx] = createCanvas(S, S);

  // Warm Swiss porcelain-ivory resin face
  const grad = cCtx.createRadialGradient(H * 0.85, H * 0.82, 12, H, H, S * 0.72);
  grad.addColorStop(0, '#FCF9F0');
  grad.addColorStop(0.55, '#F2EBDC');
  grad.addColorStop(0.9, '#E2D6BE');
  grad.addColorStop(1, '#CFC0A2');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, S, S);

  // Delicate matte champagne-gold inner hairline frame
  cCtx.strokeStyle = 'rgba(204, 156, 56, 0.42)';
  cCtx.lineWidth = 3;
  cCtx.strokeRect(24, 24, S - 48, S - 48);

  bCtx.fillStyle = '#C4C4C4';
  bCtx.fillRect(0, 0, S, S);

  const coords = PIP_LAYOUTS[pips] ?? PIP_LAYOUTS[1];
  const baseRadius = pips === 1 ? 33 : pips >= 5 ? 21 : 23;

  for (const [nx, ny] of coords) {
    const px = nx * S;
    const py = ny * S;

    // Concave bump depression
    const bGrad = bCtx.createRadialGradient(px, py, 2, px, py, baseRadius + 6);
    bGrad.addColorStop(0, '#161616');
    bGrad.addColorStop(0.7, '#343434');
    bGrad.addColorStop(0.92, '#7D7D7D');
    bGrad.addColorStop(1, '#C4C4C4');
    bCtx.fillStyle = bGrad;
    bCtx.beginPath();
    bCtx.arc(px, py, baseRadius + 6, 0, Math.PI * 2);
    bCtx.fill();

    // Champagne-gold machined counter-bore rim
    cCtx.fillStyle = '#C9972E';
    cCtx.beginPath();
    cCtx.arc(px, py, baseRadius + 3.2, 0, Math.PI * 2);
    cCtx.fill();

    if (pips === 1) {
      // Signature Monte Carlo crimson lacquered Ace pip
      const aceGrad = cCtx.createRadialGradient(
        px - baseRadius * 0.25,
        py - baseRadius * 0.25,
        3,
        px,
        py,
        baseRadius,
      );
      aceGrad.addColorStop(0, '#DE354A');
      aceGrad.addColorStop(0.6, '#AC1A2E');
      aceGrad.addColorStop(1, '#680B18');
      cCtx.fillStyle = aceGrad;
    } else {
      // Deep charcoal-ebony inlaid enamel pip
      const pipGrad = cCtx.createRadialGradient(
        px - baseRadius * 0.25,
        py - baseRadius * 0.25,
        2,
        px,
        py,
        baseRadius,
      );
      pipGrad.addColorStop(0, '#2C3342');
      pipGrad.addColorStop(0.62, '#141821');
      pipGrad.addColorStop(1, '#090B0F');
      cCtx.fillStyle = pipGrad;
    }
    cCtx.beginPath();
    cCtx.arc(px, py, baseRadius, 0, Math.PI * 2);
    cCtx.fill();
  }

  const map = new THREE.CanvasTexture(cCan);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, bumpMap };
}

/** Procedural beveled obsidian-and-champagne-gold face textures for Opponent's 5 dice */
function buildObsidianDieFaceTextures(
  pips: number,
  maxAnisotropy: number,
): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const S = FACE_TEX_SIZE;
  const H = S / 2;
  const [cCan, cCtx] = createCanvas(S, S);
  const [bCan, bCtx] = createCanvas(S, S);
  const [rCan, rCtx] = createCanvas(S, S);

  // Satin-polished obsidian slate face (#12151C palette)
  const grad = cCtx.createRadialGradient(H * 0.82, H * 0.8, 12, H, H, S * 0.74);
  grad.addColorStop(0, '#252B38');
  grad.addColorStop(0.55, '#151922');
  grad.addColorStop(1, '#0B0E14');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, S, S);

  // Precision machined matte champagne-gold corner brackets
  cCtx.strokeStyle = 'rgba(230, 178, 60, 0.42)';
  cCtx.lineWidth = 2.6;
  const m = 24;
  const arm = 22;
  const corners: readonly [number, number, number, number][] = [
    [m, m, 1, 1],
    [S - m, m, -1, 1],
    [m, S - m, 1, -1],
    [S - m, S - m, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    cCtx.beginPath();
    cCtx.moveTo(cx + dx * arm, cy);
    cCtx.lineTo(cx, cy);
    cCtx.lineTo(cx, cy + dy * arm);
    cCtx.stroke();
  }

  bCtx.fillStyle = '#C0C0C0';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#626262'; // satin obsidian body (~0.38 roughness)
  rCtx.fillRect(0, 0, S, S);

  const coords = PIP_LAYOUTS[pips] ?? PIP_LAYOUTS[1];
  const baseRadius = pips === 1 ? 33 : pips >= 5 ? 21 : 23;

  for (const [nx, ny] of coords) {
    const px = nx * S;
    const py = ny * S;

    // Dark recessed counter-bore bevel
    cCtx.fillStyle = 'rgba(4, 5, 8, 0.9)';
    cCtx.beginPath();
    cCtx.arc(px, py, baseRadius + 4, 0, Math.PI * 2);
    cCtx.fill();

    const bGrad = bCtx.createRadialGradient(px, py, 2, px, py, baseRadius + 5);
    bGrad.addColorStop(0, '#181818');
    bGrad.addColorStop(0.72, '#343434');
    bGrad.addColorStop(0.92, '#7C7C7C');
    bGrad.addColorStop(1, '#C0C0C0');
    bCtx.fillStyle = bGrad;
    bCtx.beginPath();
    bCtx.arc(px, py, baseRadius + 5, 0, Math.PI * 2);
    bCtx.fill();

    // Brushed champagne-gold metallic pip (#E6B23C)
    const pipGrad = cCtx.createRadialGradient(
      px - baseRadius * 0.28,
      py - baseRadius * 0.28,
      2,
      px,
      py,
      baseRadius,
    );
    pipGrad.addColorStop(0, '#FFF4CE');
    pipGrad.addColorStop(0.38, '#F2C65A');
    pipGrad.addColorStop(0.78, '#D79E28');
    pipGrad.addColorStop(1, '#8E6210');
    cCtx.fillStyle = pipGrad;
    cCtx.beginPath();
    cCtx.arc(px, py, baseRadius, 0, Math.PI * 2);
    cCtx.fill();

    if (pips === 1) {
      // Engraved inner obsidian diamond center inside the champagne-gold Ace medallion
      const d = baseRadius * 0.44;
      cCtx.fillStyle = '#12151C';
      cCtx.beginPath();
      cCtx.moveTo(px, py - d);
      cCtx.lineTo(px + d * 0.85, py);
      cCtx.lineTo(px, py + d);
      cCtx.lineTo(px - d * 0.85, py);
      cCtx.closePath();
      cCtx.fill();
    }

    // Polished gold specular roughness inside pip (~0.18)
    rCtx.fillStyle = '#2E2E2E';
    rCtx.beginPath();
    rCtx.arc(px, py, baseRadius, 0, Math.PI * 2);
    rCtx.fill();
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

function buildContactShadowTexture(): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = createCanvas(S, S);
  const grad = ctx.createRadialGradient(S / 2, S / 2, S * 0.08, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.36)');
  grad.addColorStop(0.84, 'rgba(0, 0, 0, 0.08)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Graceful 2D luxury fallback when WebGL is unavailable */
function LiarsDiceFallback({
  phase,
  playerDice,
  opponentDice,
  cupPeeking,
  challengedFace,
  onTogglePeek,
}: {
  phase: LiarsStagePhase;
  playerDice: readonly number[];
  opponentDice: readonly number[];
  cupPeeking: boolean;
  challengedFace: number | null;
  onTogglePeek?: () => void;
}) {
  const renderDieRow = (
    dice: readonly number[],
    sealed: boolean,
    style: 'obsidian' | 'ivory',
  ) => (
    <div className="flex items-center justify-center gap-2.5 sm:gap-3">
      {dice.map((rawVal, idx) => {
        const val = clampDieFace(rawVal);
        const matched = phase === 'revealed' && challengedFace === val;
        const dimmed = phase === 'revealed' && challengedFace !== null && challengedFace !== val;
        const pips = PIP_LAYOUTS[val] ?? PIP_LAYOUTS[1];

        if (sealed) {
          return (
            <div
              key={idx}
              className="flex h-13 w-13 flex-col items-center justify-center rounded-lg border border-[#E6B23C]/25 bg-[#12151C]"
            >
              <span className="h-2 w-2 rounded-full bg-[#E6B23C]/70" />
              <span className="mt-1 font-mono text-[8px] uppercase text-[#8E95A5]">sealed</span>
            </div>
          );
        }

        const isObsidian = style === 'obsidian';
        return (
          <div
            key={idx}
            className={[
              'relative h-13 w-13 rounded-lg border transition-all duration-300',
              isObsidian
                ? 'bg-gradient-to-br from-[#232834] via-[#141821] to-[#0B0E14]'
                : 'bg-gradient-to-br from-[#FCF9F0] via-[#EFE7D4] to-[#D8CBB0]',
              matched
                ? 'border-[#E6B23C] ring-1 ring-[#E6B23C] -translate-y-1.5'
                : isObsidian
                  ? 'border-[#E6B23C]/35'
                  : 'border-[#C9A85B]/60',
              dimmed ? 'opacity-40 scale-95' : '',
            ].join(' ')}
          >
            {pips.map(([nx, ny], pIdx) => (
              <span
                key={pIdx}
                style={{ left: `${nx * 100}%`, top: `${ny * 100}%` }}
                className={[
                  'absolute -translate-x-1/2 -translate-y-1/2 rounded-full',
                  val === 1 ? 'h-3 w-3' : 'h-2.25 w-2.25',
                  isObsidian
                    ? 'bg-[#E6B23C]'
                    : val === 1
                      ? 'bg-[#B81E32]'
                      : 'bg-[#141821]',
                ].join(' ')}
              />
            ))}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full w-full items-center justify-center p-6">
      <div className="flex w-full max-w-[620px] flex-col items-center justify-between gap-6 rounded-2xl border-4 border-[#2B1D17] bg-[#0F2D24] px-6 py-7 shadow-[0_20px_50px_rgba(0,0,0,0.55)]">
        <div className="flex flex-col items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#E6B23C]/75">
            Seat II · {phase === 'revealed' ? 'Revealed' : 'Cup Sealed'}
          </span>
          {renderDieRow(opponentDice, phase !== 'revealed', 'obsidian')}
        </div>

        <div className="h-px w-full bg-[#E6B23C]/25" />

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            disabled={phase === 'idle' || phase === 'revealed' || !onTogglePeek}
            onClick={onTogglePeek}
            className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#E6B23C]/85 hover:text-[#E6B23C] disabled:opacity-70 cursor-pointer"
          >
            Seat I · {phase === 'idle' || !cupPeeking ? 'Cup Sealed' : 'Your Dice'}
          </button>
          {renderDieRow(playerDice, phase === 'idle' || !cupPeeking, 'ivory')}
        </div>
      </div>
    </div>
  );
}

interface DieAnimSlot {
  mesh: THREE.Mesh;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  shadow: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  homePos: THREE.Vector3;
  sealedPos: THREE.Vector3;
  yawOffset: number;
  tumbleAxis: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  matState: 'normal' | 'matched' | 'dimmed';
}

export function ThreeLiarsDiceStage({
  phase,
  playerDice,
  opponentDice,
  cupPeeking,
  rollTrigger,
  opponentRattleTrigger,
  challengedFace,
  outcome = null,
  onTogglePeek,
  className,
}: ThreeLiarsDiceStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const onTogglePeekRef = useRef(onTogglePeek);
  onTogglePeekRef.current = onTogglePeek;

  const animRef = useRef({
    phase,
    playerDice: playerDice.slice(0, 5).map(clampDieFace),
    opponentDice: opponentDice.slice(0, 5).map(clampDieFace),
    cupPeeking,
    challengedFace,
    outcome,
    lastRollTrigger: rollTrigger,
    lastRattleTrigger: opponentRattleTrigger,
    shakeStart: -10000,
    shakeDuration: 520,
    rattleStart: -10000,
    rattleDuration: 380,
    playerDiceRollStart: -10000,
    oppDiceRevealStart: -10000,
    wasRevealed: phase === 'revealed',
    playerLiftT: phase !== 'idle' && cupPeeking ? 1 : 0,
    oppLiftT: phase === 'revealed' ? 1 : 0,
    pointerX: 0,
    pointerY: 0,
    smoothPointerX: 0,
    smoothPointerY: 0,
  });

  // Sync React gameplay state into mutable Three.js rAF animation controller
  useEffect(() => {
    const s = animRef.current;
    const now = performance.now();
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    s.phase = phase;
    s.playerDice = playerDice.slice(0, 5).map(clampDieFace);
    s.opponentDice = opponentDice.slice(0, 5).map(clampDieFace);
    s.cupPeeking = cupPeeking;
    s.challengedFace = challengedFace;
    s.outcome = outcome;

    if (rollTrigger > 0 && rollTrigger !== s.lastRollTrigger) {
      s.lastRollTrigger = rollTrigger;
      s.shakeDuration = reducedMotion ? 160 : 540;
      s.shakeStart = now;
      s.playerDiceRollStart = now + (reducedMotion ? 80 : 400);
    }

    if (opponentRattleTrigger > 0 && opponentRattleTrigger !== s.lastRattleTrigger) {
      s.lastRattleTrigger = opponentRattleTrigger;
      s.rattleDuration = reducedMotion ? 140 : 380;
      s.rattleStart = now;
    }

    if (phase === 'revealed' && !s.wasRevealed) {
      s.oppDiceRevealStart = now + (reducedMotion ? 0 : 80);
    }
    s.wasRevealed = phase === 'revealed';
  }, [phase, playerDice, opponentDice, cupPeeking, rollTrigger, opponentRattleTrigger, challengedFace, outcome]);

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
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const scene = new THREE.Scene();

    // Angled 3/4 architectural tabletop camera
    const camera = new THREE.PerspectiveCamera(33, 1.4, 0.1, 50);
    const camLookTarget = new THREE.Vector3(0, 0.08, 0.16);

    // PMREM Studio Reflections via RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.92;
    roomEnv.dispose();
    pmrem.dispose();

    // Monte Carlo Studio Lighting Rig (1 shadow-casting key + cool fill + champagne rim + showdown spot)
    const keyLight = new THREE.DirectionalLight(0xfff1d8, 2.35);
    keyLight.position.set(3.6, 7.8, 4.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -4.6;
    keyLight.shadow.camera.right = 4.6;
    keyLight.shadow.camera.top = 3.9;
    keyLight.shadow.camera.bottom = -3.9;
    keyLight.shadow.camera.near = 1.5;
    keyLight.shadow.camera.far = 18.0;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    keyLight.shadow.radius = 2.6;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xa6bcd8, 0.82);
    fillLight.position.set(-4.8, 4.4, 3.0);
    scene.add(fillLight);

    const goldRim = new THREE.PointLight(0xe6b23c, 5.2, 18, 1.5);
    goldRim.position.set(-0.3, 3.5, -5.0);
    scene.add(goldRim);

    const showdownSpot = new THREE.PointLight(0xf3c65d, 0.0, 12, 1.5);
    showdownSpot.position.set(0, 3.4, 0.15);
    scene.add(showdownSpot);

    // Track all GPU disposables deterministically
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];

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

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const walnutTex = buildWalnutTextures(maxAnisotropy);
    const baizeTex = buildBaizeTextures(maxAnisotropy);
    const leatherTex = buildLeatherTextures(maxAnisotropy);
    const shadowTex = buildContactShadowTexture();

    trackTex(walnutTex.map);
    trackTex(walnutTex.bumpMap);
    trackTex(baizeTex.map);
    trackTex(baizeTex.bumpMap);
    trackTex(leatherTex.map);
    trackTex(leatherTex.bumpMap);
    trackTex(leatherTex.roughnessMap);
    trackTex(shadowTex);

    // Shared Swiss Luxury PBR Material Kit
    const walnutMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: walnutTex.map,
        bumpMap: walnutTex.bumpMap,
        bumpScale: 0.016,
        roughness: 0.36,
        metalness: 0.05,
        clearcoat: 0.56,
        clearcoatRoughness: 0.18,
        envMapIntensity: 1.15,
      }),
    );

    const obsidianPlinthMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x12151c,
        roughness: 0.44,
        metalness: 0.62,
        envMapIntensity: 1.05,
      }),
    );

    const brushedBrassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6b23c,
        metalness: 0.94,
        roughness: 0.23,
        clearcoat: 0.3,
        clearcoatRoughness: 0.18,
        envMapIntensity: 1.42,
      }),
    );

    const satinGoldMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd7a030,
        metalness: 0.92,
        roughness: 0.29,
        envMapIntensity: 1.3,
      }),
    );

    const baizeMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: baizeTex.map,
        bumpMap: baizeTex.bumpMap,
        bumpScale: 0.012,
        roughness: 0.91,
        metalness: 0.0,
        envMapIntensity: 0.32,
      }),
    );

    const oppLeatherMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xc2b2aa,
        map: leatherTex.map,
        bumpMap: leatherTex.bumpMap,
        bumpScale: 0.024,
        roughnessMap: leatherTex.roughnessMap,
        roughness: 0.95,
        metalness: 0.04,
        clearcoat: 0.12,
        clearcoatRoughness: 0.52,
        envMapIntensity: 0.92,
      }),
    );

    const plrLeatherMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe2c7b8,
        map: leatherTex.map,
        bumpMap: leatherTex.bumpMap,
        bumpScale: 0.024,
        roughnessMap: leatherTex.roughnessMap,
        roughness: 0.92,
        metalness: 0.04,
        clearcoat: 0.15,
        clearcoatRoughness: 0.48,
        envMapIntensity: 0.95,
      }),
    );

    const crimsonFeltMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c131e,
        roughness: 0.94,
        metalness: 0.0,
        envMapIntensity: 0.22,
      }),
    );

    // =========================================================================
    // 1. SCULPTED OCTAGONAL DARK WALNUT & EMERALD-SLATE BAIZE DICE TRAY
    // =========================================================================
    const trayGroup = new THREE.Group();
    trayGroup.name = 'octagonalWalnutDiceTray';
    scene.add(trayGroup);

    // Lower stepped obsidian-slate plinth beneath the walnut rail
    const plinthShape = buildOctagonShape(
      TRAY_OUTER_W + 0.12,
      TRAY_OUTER_D + 0.12,
      TRAY_OUTER_CHAMFER + 0.05,
    );
    const plinthGeo = trackGeo(
      new THREE.ExtrudeGeometry(plinthShape, {
        depth: 0.15,
        bevelEnabled: true,
        bevelThickness: 0.025,
        bevelSize: 0.025,
        bevelSegments: 2,
      }),
    );
    plinthGeo.rotateX(-Math.PI / 2);
    const plinthMesh = new THREE.Mesh(plinthGeo, obsidianPlinthMat);
    plinthMesh.position.y = -0.175;
    plinthMesh.receiveShadow = true;
    plinthMesh.name = 'trayObsidianPlinth';
    trayGroup.add(plinthMesh);

    // Sculpted raised dark walnut octagonal rim wall
    const wallShape = buildOctagonShape(TRAY_OUTER_W, TRAY_OUTER_D, TRAY_OUTER_CHAMFER);
    wallShape.holes.push(buildOctagonHolePath(TRAY_INNER_W, TRAY_INNER_D, TRAY_INNER_CHAMFER));
    const wallGeo = trackGeo(
      new THREE.ExtrudeGeometry(wallShape, {
        depth: TRAY_WALL_H,
        bevelEnabled: true,
        bevelThickness: 0.048,
        bevelSize: 0.038,
        bevelSegments: 3,
      }),
    );
    wallGeo.rotateX(-Math.PI / 2);
    const wallMesh = new THREE.Mesh(wallGeo, walnutMat);
    wallMesh.position.y = -0.02;
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    wallMesh.name = 'walnutOctagonalRail';
    trayGroup.add(wallMesh);

    // Precision inner brushed-brass perimeter trim collar framing the emerald baize
    const innerBrassShape = buildOctagonShape(
      TRAY_INNER_W + 0.042,
      TRAY_INNER_D + 0.042,
      TRAY_INNER_CHAMFER + 0.018,
    );
    innerBrassShape.holes.push(
      buildOctagonHolePath(TRAY_INNER_W - 0.015, TRAY_INNER_D - 0.015, TRAY_INNER_CHAMFER - 0.006),
    );
    const innerBrassGeo = trackGeo(
      new THREE.ExtrudeGeometry(innerBrassShape, {
        depth: 0.028,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.006,
        bevelSegments: 2,
      }),
    );
    innerBrassGeo.rotateX(-Math.PI / 2);
    const innerBrassMesh = new THREE.Mesh(innerBrassGeo, brushedBrassMat);
    innerBrassMesh.position.y = 0.002;
    innerBrassMesh.receiveShadow = true;
    innerBrassMesh.name = 'innerBrassPerimeterTrim';
    trayGroup.add(innerBrassMesh);

    // 8 Chamfered Brushed-Brass Corner Inlays flush on the walnut octagonal rail corners
    const outerPts = getOctagonPoints(TRAY_OUTER_W - 0.06, TRAY_OUTER_D - 0.06, TRAY_OUTER_CHAMFER - 0.03);
    const innerPts = getOctagonPoints(TRAY_INNER_W + 0.06, TRAY_INNER_D + 0.06, TRAY_INNER_CHAMFER + 0.03);
    const inlayGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.018, 0.34));
    const cornerInlays = new THREE.InstancedMesh(inlayGeo, brushedBrassMat, 8);
    cornerInlays.name = 'brassCornerInlays';
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 8; i += 1) {
      const ox = outerPts[i][0];
      const oz = -outerPts[i][1];
      const ix = innerPts[i][0];
      const iz = -innerPts[i][1];
      const mx = (ox + ix) * 0.5;
      const mz = (oz + iz) * 0.5;
      const angle = Math.atan2(ox - ix, oz - iz);
      // Wall bevel top rests at y = -0.02 + TRAY_WALL_H + 0.048 = 0.368; seat brass inlays proud at 0.372
      dummy.position.set(mx, TRAY_WALL_H + 0.032, mz);
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cornerInlays.setMatrixAt(i, dummy.matrix);
    }
    cornerInlays.instanceMatrix.needsUpdate = true;
    trayGroup.add(cornerInlays);

    // Subtle outer brass accent molding along top of obsidian plinth
    const plinthTrimShape = buildOctagonShape(
      TRAY_OUTER_W + 0.105,
      TRAY_OUTER_D + 0.105,
      TRAY_OUTER_CHAMFER + 0.044,
    );
    plinthTrimShape.holes.push(
      buildOctagonHolePath(TRAY_OUTER_W + 0.036, TRAY_OUTER_D + 0.036, TRAY_OUTER_CHAMFER + 0.014),
    );
    const plinthTrimGeo = trackGeo(
      new THREE.ExtrudeGeometry(plinthTrimShape, {
        depth: 0.016,
        bevelEnabled: false,
      }),
    );
    plinthTrimGeo.rotateX(-Math.PI / 2);
    const plinthTrimMesh = new THREE.Mesh(plinthTrimGeo, satinGoldMat);
    plinthTrimMesh.position.y = -0.014;
    trayGroup.add(plinthTrimMesh);

    // Emerald-Slate Baize Playfield Bed (y = 0) with exact planar world-to-canvas UV mapping
    const feltShape = buildOctagonShape(TRAY_INNER_W + 0.02, TRAY_INNER_D + 0.02, TRAY_INNER_CHAMFER);
    const feltGeo = trackGeo(new THREE.ShapeGeometry(feltShape));
    feltGeo.rotateX(-Math.PI / 2);
    const fPos = feltGeo.attributes.position;
    const fUv = feltGeo.attributes.uv;
    for (let i = 0; i < fPos.count; i += 1) {
      const px = fPos.getX(i);
      const pz = fPos.getZ(i);
      fUv.setXY(
        i,
        (px + TRAY_INNER_W) / (2 * TRAY_INNER_W),
        1 - (pz + TRAY_INNER_D) / (2 * TRAY_INNER_D),
      );
    }
    fUv.needsUpdate = true;
    const feltMesh = new THREE.Mesh(feltGeo, baizeMat);
    feltMesh.position.y = 0;
    feltMesh.receiveShadow = true;
    feltMesh.name = 'emeraldBaizePlayfield';
    trayGroup.add(feltMesh);

    // Grounded soft floor shadow beneath the entire octagonal tray
    const trayFloorShadowGeo = trackGeo(new THREE.PlaneGeometry(9.6, 7.2));
    const trayFloorShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.72,
      }),
    );
    const trayFloorShadow = new THREE.Mesh(trayFloorShadowGeo, trayFloorShadowMat);
    trayFloorShadow.rotation.x = -Math.PI / 2;
    trayFloorShadow.position.y = -0.21;
    scene.add(trayFloorShadow);

    // =========================================================================
    // 2. TWO SCULPTED 3D STITCHED-LEATHER DICE CUPS (LatheGeometry)
    // =========================================================================
    // Shared outer fluted leather shell profile (y=0 mouth -> y=1.22 closed cap, normals face outward)
    const cupOuterProfile = [
      new THREE.Vector2(0.79, 0.045),
      new THREE.Vector2(0.785, 0.14),
      new THREE.Vector2(0.768, 0.23),
      new THREE.Vector2(0.778, 0.27), // Subtle lower decorative grip flute rib
      new THREE.Vector2(0.752, 0.31),
      new THREE.Vector2(0.706, 0.56),
      new THREE.Vector2(0.662, 0.8),
      new THREE.Vector2(0.642, 0.94),
      new THREE.Vector2(0.651, 0.975), // Subtle upper stitched collar rib
      new THREE.Vector2(0.625, 1.015),
      new THREE.Vector2(0.602, 1.15),
      new THREE.Vector2(0.576, 1.205),
      new THREE.Vector2(0.515, 1.225),
      new THREE.Vector2(0.0, 1.23),
    ];
    const cupOuterGeo = trackGeo(new THREE.LatheGeometry(cupOuterProfile, 64));

    // Shared inner hollow deep crimson felt lining (ordered ceiling -> mouth so normals face inward)
    const cupInnerProfile = [
      new THREE.Vector2(0.0, 1.14),
      new THREE.Vector2(0.49, 1.14),
      new THREE.Vector2(0.54, 1.02),
      new THREE.Vector2(0.635, 0.54),
      new THREE.Vector2(0.715, 0.045),
    ];
    const cupInnerGeo = trackGeo(new THREE.LatheGeometry(cupInnerProfile, 56));

    // Shared turned brushed-brass rim collar wrapping open mouth lip
    const brassCollarProfile = [
      new THREE.Vector2(0.708, 0.055),
      new THREE.Vector2(0.714, 0.014),
      new THREE.Vector2(0.756, 0.0),
      new THREE.Vector2(0.805, 0.015),
      new THREE.Vector2(0.812, 0.052),
      new THREE.Vector2(0.788, 0.072),
    ];
    const brassCollarGeo = trackGeo(new THREE.LatheGeometry(brassCollarProfile, 64));

    // Shared brushed-brass top cap inlay ring & central crest medallion
    const capRingGeo = trackGeo(new THREE.TorusGeometry(0.45, 0.014, 12, 56));
    capRingGeo.rotateX(Math.PI / 2);
    const capCrestGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.2, 0.016, 8));

    const createLeatherCup = (name: string, leatherMat: THREE.Material): THREE.Group => {
      const group = new THREE.Group();
      group.name = name;

      const outerMesh = new THREE.Mesh(cupOuterGeo, leatherMat);
      outerMesh.castShadow = true;
      outerMesh.receiveShadow = true;
      outerMesh.name = `${name}LeatherBody`;
      group.add(outerMesh);

      const innerMesh = new THREE.Mesh(cupInnerGeo, crimsonFeltMat);
      innerMesh.receiveShadow = true;
      innerMesh.name = `${name}CrimsonFelt`;
      group.add(innerMesh);

      const collarMesh = new THREE.Mesh(brassCollarGeo, brushedBrassMat);
      collarMesh.castShadow = true;
      collarMesh.name = `${name}BrassCollar`;
      group.add(collarMesh);

      const capRing = new THREE.Mesh(capRingGeo, brushedBrassMat);
      capRing.position.y = 1.228;
      group.add(capRing);

      const capCrest = new THREE.Mesh(capCrestGeo, satinGoldMat);
      capCrest.position.y = 1.232;
      group.add(capCrest);

      return group;
    };

    const oppCupGroup = createLeatherCup('opponentDiceCup', oppLeatherMat);
    const plrCupGroup = createLeatherCup('playerDiceCup', plrLeatherMat);
    scene.add(oppCupGroup, plrCupGroup);

    // Dynamic contact shadows underneath both leather cups
    const cupShadowGeo = trackGeo(new THREE.PlaneGeometry(2.1, 2.1));
    const oppCupShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.62,
      }),
    );
    const plrCupShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.62,
      }),
    );
    const oppCupShadow = new THREE.Mesh(cupShadowGeo, oppCupShadowMat);
    oppCupShadow.rotation.x = -Math.PI / 2;
    oppCupShadow.position.set(0, 0.005, SEAT_OPP_Z);
    const plrCupShadow = new THREE.Mesh(cupShadowGeo, plrCupShadowMat);
    plrCupShadow.rotation.x = -Math.PI / 2;
    plrCupShadow.position.set(0, 0.005, SEAT_PLR_Z);
    scene.add(oppCupShadow, plrCupShadow);

    // Exact analytical resting poses for both lifted cups (crimson felt mouths angled toward camera)
    const oppRestPose = computeRestingCupPose(-2.48, -0.78, 0.82, 0.57);
    const plrRestPose = computeRestingCupPose(2.48, 0.76, -0.88, 0.47);
    const oppSealedPos = new THREE.Vector3(0, 0, SEAT_OPP_Z);
    const plrSealedPos = new THREE.Vector3(0, 0, SEAT_PLR_Z);

    // =========================================================================
    // 3. TEN PHYSICAL 3D BEVELED DICE (5 OBSIDIAN-GOLD + 5 IVORY-GOLD/CRIMSON)
    // =========================================================================
    const dieGeo = trackGeo(new RoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, 4, 0.072));
    const haloGeo = trackGeo(new THREE.RingGeometry(0.285, 0.345, 36));
    haloGeo.rotateX(-Math.PI / 2);
    const dieShadowGeo = trackGeo(new THREE.PlaneGeometry(0.76, 0.76));

    // Build shared texture sets (strictly 12 ivory + 18 obsidian = 30 die textures)
    const ivoryTexSets = GROUP_PIPS.map((pips) => {
      const t = buildIvoryDieFaceTextures(pips, maxAnisotropy);
      trackTex(t.map);
      trackTex(t.bumpMap);
      return t;
    });

    const obsidianTexSets = GROUP_PIPS.map((pips) => {
      const t = buildObsidianDieFaceTextures(pips, maxAnisotropy);
      trackTex(t.map);
      trackTex(t.bumpMap);
      trackTex(t.roughnessMap);
      return t;
    });

    const makeIvoryMaterialSet = (variant: 'normal' | 'matched' | 'dimmed') =>
      ivoryTexSets.map((t) =>
        trackMat(
          new THREE.MeshPhysicalMaterial({
            map: t.map,
            bumpMap: t.bumpMap,
            bumpScale: 0.028,
            color: variant === 'dimmed' ? 0x707580 : 0xffffff,
            roughness: variant === 'matched' ? 0.16 : 0.24,
            metalness: 0.05,
            clearcoat: variant === 'dimmed' ? 0.35 : 0.88,
            clearcoatRoughness: 0.09,
            emissive: new THREE.Color(variant === 'matched' ? 0xe6b23c : 0x000000),
            emissiveIntensity: variant === 'matched' ? 0.2 : 0.0,
            envMapIntensity: variant === 'matched' ? 1.48 : variant === 'dimmed' ? 0.55 : 1.15,
          }),
        ),
      );

    const makeObsidianMaterialSet = (variant: 'normal' | 'matched' | 'dimmed') =>
      obsidianTexSets.map((t) =>
        trackMat(
          new THREE.MeshPhysicalMaterial({
            map: t.map,
            bumpMap: t.bumpMap,
            bumpScale: 0.032,
            roughnessMap: t.roughnessMap,
            roughness: 1.0,
            color: variant === 'dimmed' ? 0x626875 : 0xffffff,
            metalness: variant === 'dimmed' ? 0.25 : 0.42,
            clearcoat: variant === 'dimmed' ? 0.3 : 0.85,
            clearcoatRoughness: 0.12,
            emissive: new THREE.Color(variant === 'matched' ? 0xe6b23c : 0x000000),
            emissiveIntensity: variant === 'matched' ? 0.22 : 0.0,
            envMapIntensity: variant === 'matched' ? 1.55 : variant === 'dimmed' ? 0.55 : 1.25,
          }),
        ),
      );

    const ivoryMats = {
      normal: makeIvoryMaterialSet('normal'),
      matched: makeIvoryMaterialSet('matched'),
      dimmed: makeIvoryMaterialSet('dimmed'),
    };

    const obsidianMats = {
      normal: makeObsidianMaterialSet('normal'),
      matched: makeObsidianMaterialSet('matched'),
      dimmed: makeObsidianMaterialSet('dimmed'),
    };

    const buildDieSlots = (
      side: 'opponent' | 'player',
      baseMats: THREE.Material[],
      seatZ: number,
      zJitter: readonly number[],
      yawOffsets: readonly number[],
    ): DieAnimSlot[] => {
      const slots: DieAnimSlot[] = [];
      for (let i = 0; i < 5; i += 1) {
        const homePos = new THREE.Vector3(DIE_SLOTS_X[i], DIE_HALF, seatZ + zJitter[i]);
        const [sx, sz] = SEALED_CLUSTER[i];
        const sealedPos = new THREE.Vector3(sx, DIE_HALF * 0.72, seatZ + sz);

        const mesh = new THREE.Mesh(dieGeo, baseMats);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.name = `${side}Die_${i}`;
        mesh.position.copy(sealedPos);
        scene.add(mesh);

        const haloMat = trackMat(
          new THREE.MeshBasicMaterial({
            color: 0xe6b23c,
            transparent: true,
            opacity: 0,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        const halo = new THREE.Mesh(haloGeo, haloMat);
        halo.position.set(homePos.x, 0.009, homePos.z);
        halo.name = `${side}MatchHalo_${i}`;
        scene.add(halo);

        const shadowMat = trackMat(
          new THREE.MeshBasicMaterial({
            map: shadowTex,
            transparent: true,
            depthWrite: false,
            opacity: 0,
          }),
        );
        const shadow = new THREE.Mesh(dieShadowGeo, shadowMat);
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.set(homePos.x, 0.004, homePos.z);
        scene.add(shadow);

        const tumbleAxis = new THREE.Vector3(
          (i % 2 === 0 ? 1 : -1) * (0.7 + i * 0.14),
          0.35 + (i % 3) * 0.18,
          side === 'player' ? -0.65 : 0.65,
        ).normalize();

        slots.push({
          mesh,
          halo,
          haloMat,
          shadow,
          shadowMat,
          homePos,
          sealedPos,
          yawOffset: yawOffsets[i],
          tumbleAxis,
          targetQuat: new THREE.Quaternion(),
          matState: 'normal',
        });
      }
      return slots;
    };

    const oppDiceSlots = buildDieSlots(
      'opponent',
      obsidianMats.normal,
      SEAT_OPP_Z,
      OPP_Z_JITTER,
      OPP_YAW_OFFSETS,
    );
    const plrDiceSlots = buildDieSlots(
      'player',
      ivoryMats.normal,
      SEAT_PLR_Z,
      PLR_Z_JITTER,
      PLR_YAW_OFFSETS,
    );

    // =========================================================================
    // 4. RESPONSIVE FRAMING, POINTER PARALLAX & INTERACTIVE CUP RAYCASTING
    // =========================================================================
    let baseCamDist = 9.4;
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);

      const aspect = w / h;
      camera.aspect = aspect;
      // Pull camera back ~12% so all octagonal brass corners & bottom rails breathe inside the stage
      baseCamDist = Math.max(10.35, 14.1 / Math.max(0.75, aspect));
      camera.position.set(0, baseCamDist * 0.655, baseCamDist * 0.74);
      camera.lookAt(camLookTarget);
      camera.updateProjectionMatrix();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const raycaster = new THREE.Raycaster();
    const ndcPointer = new THREE.Vector2();

    const onPointerMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((ev.clientY - rect.top) / rect.height) * 2 - 1;
      animRef.current.pointerX = nx;
      animRef.current.pointerY = ny;

      // Subtle pointer cue when hovering Player Cup during active round
      const active =
        animRef.current.phase === 'player-turn' || animRef.current.phase === 'opponent-turn';
      if (active && onTogglePeekRef.current) {
        ndcPointer.set(nx, -ny);
        raycaster.setFromCamera(ndcPointer, camera);
        const hits = raycaster.intersectObject(plrCupGroup, true);
        canvas.style.cursor = hits.length > 0 ? 'pointer' : 'default';
      } else {
        canvas.style.cursor = 'default';
      }
    };

    const onPointerLeave = () => {
      animRef.current.pointerX = 0;
      animRef.current.pointerY = 0;
      canvas.style.cursor = 'default';
    };

    const onCanvasClick = (ev: MouseEvent) => {
      const s = animRef.current;
      if ((s.phase !== 'player-turn' && s.phase !== 'opponent-turn') || !onTogglePeekRef.current) {
        return;
      }
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      ndcPointer.set(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -(((ev.clientY - rect.top) / rect.height) * 2 - 1),
      );
      raycaster.setFromCamera(ndcPointer, camera);
      if (raycaster.intersectObject(plrCupGroup, true).length > 0) {
        onTogglePeekRef.current();
      }
    };

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglFailed(true);
    };

    container.addEventListener('pointermove', onPointerMove, { passive: true });
    container.addEventListener('pointerleave', onPointerLeave, { passive: true });
    canvas.addEventListener('click', onCanvasClick);
    canvas.addEventListener('webglcontextlost', onContextLost, false);

    // =========================================================================
    // 5. CONTINUOUS 60FPS ANIMATION & CHOREOGRAPHY LOOP
    // =========================================================================
    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const spinQuat = new THREE.Quaternion();
    const shakeQuat = new THREE.Quaternion();
    const shakeEuler = new THREE.Euler();

    let rafId: number | null = null;
    const clockStart = performance.now();
    let prevTime = clockStart;

    const applyCupTransform = (
      cupGroup: THREE.Group,
      cupShadow: THREE.Mesh,
      cupShadowMat: THREE.MeshBasicMaterial,
      sealedPos: THREE.Vector3,
      restPose: { pos: THREE.Vector3; quat: THREE.Quaternion },
      liftT: number,
      shakeOffsetX: number,
      shakeOffsetY: number,
      shakeOffsetZ: number,
      shakeTiltX: number,
      shakeTiltZ: number,
    ) => {
      // Lift cleanly upward first (0..0.38) before swinging sideways and tilting onto its flank (0.38..1.0)
      const slideT = smoothstep(0.24, 1.0, liftT);
      const tiltT = smoothstep(0.32, 0.96, liftT);
      const arcLift = Math.sin(liftT * Math.PI) * 1.22;

      tmpPos.lerpVectors(sealedPos, restPose.pos, slideT);
      tmpPos.x += shakeOffsetX;
      tmpPos.y += arcLift + shakeOffsetY;
      tmpPos.z += shakeOffsetZ;
      cupGroup.position.copy(tmpPos);

      tmpQuat.copy(IDENTITY_QUAT).slerp(restPose.quat, tiltT);
      if (Math.abs(shakeTiltX) > 0.0001 || Math.abs(shakeTiltZ) > 0.0001) {
        shakeEuler.set(shakeTiltX, 0, shakeTiltZ);
        shakeQuat.setFromEuler(shakeEuler);
        tmpQuat.multiply(shakeQuat);
      }
      cupGroup.quaternion.copy(tmpQuat);

      // Update cup contact shadow beneath current XZ footprint
      const shadowHeightNorm = Math.max(0, Math.min(1, (arcLift + shakeOffsetY) / 1.35));
      cupShadow.position.set(
        tmpPos.x - (restPose.pos.x - sealedPos.x) * 0.06 * slideT,
        0.005,
        tmpPos.z,
      );
      const sc = 1 + slideT * 0.14 - shadowHeightNorm * 0.25;
      cupShadow.scale.set(sc, sc * (1 - slideT * 0.12), 1);
      cupShadowMat.opacity = 0.62 * (1 - shadowHeightNorm * 0.56);
    };

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      const elapsed = (now - clockStart) / 1000;
      const reducedMotion = Boolean(reducedMotionQuery?.matches);
      const s = animRef.current;

      // Damped hover parallax
      const pDamp = 1 - Math.exp(-dt * 6.5);
      s.smoothPointerX += (s.pointerX - s.smoothPointerX) * pDamp;
      s.smoothPointerY += (s.pointerY - s.smoothPointerY) * pDamp;

      // --- Round Roll Dual-Cup Shake Envelope ---
      const shakeElapsed = now - s.shakeStart;
      const isShaking = shakeElapsed >= 0 && shakeElapsed < s.shakeDuration;
      let plrShakeX = 0;
      let plrShakeY = 0;
      let plrShakeZ = 0;
      let plrShakeTiltX = 0;
      let plrShakeTiltZ = 0;
      let oppShakeX = 0;
      let oppShakeY = 0;
      let oppShakeZ = 0;
      let oppShakeTiltX = 0;
      let oppShakeTiltZ = 0;

      if (isShaking && !reducedMotion) {
        const u = shakeElapsed / s.shakeDuration;
        if (u < 0.82) {
          const su = u / 0.82;
          const env = Math.sin(su * Math.PI);
          const osc = Math.sin(su * Math.PI * 6.5);
          const oscOpp = Math.sin(su * Math.PI * 6.5 + 1.35);

          plrShakeX = osc * 0.18 * env;
          plrShakeY = 0.24 * env + Math.abs(osc) * 0.08 * env;
          plrShakeZ = Math.cos(su * Math.PI * 5.0) * 0.07 * env;
          plrShakeTiltZ = -osc * 0.26 * env;
          plrShakeTiltX = Math.cos(su * Math.PI * 5.0) * 0.14 * env;

          oppShakeX = oscOpp * 0.18 * env;
          oppShakeY = 0.24 * env + Math.abs(oscOpp) * 0.08 * env;
          oppShakeZ = Math.cos(su * Math.PI * 5.0 + 1.1) * 0.07 * env;
          oppShakeTiltZ = -oscOpp * 0.26 * env;
          oppShakeTiltX = Math.cos(su * Math.PI * 5.0 + 1.1) * 0.14 * env;
        } else {
          // Crisp cushioned settle onto baize
          const slamU = (u - 0.82) / 0.18;
          const hop = Math.sin(slamU * Math.PI) * 0.045;
          plrShakeY = hop;
          oppShakeY = hop;
        }
      }

      // --- Opponent Thinking Micro-Rattle & Raise Tap ---
      const rattleElapsed = now - s.rattleStart;
      if (!isShaking && s.phase !== 'revealed' && !reducedMotion) {
        if (rattleElapsed >= 0 && rattleElapsed < s.rattleDuration) {
          const ru = rattleElapsed / s.rattleDuration;
          const env = Math.sin(ru * Math.PI);
          const tap = Math.sin(ru * Math.PI * 4.0);
          oppShakeX += tap * 0.07 * env;
          oppShakeY += Math.abs(tap) * 0.11 * env;
          oppShakeTiltZ += -tap * 0.15 * env;
        } else if (s.phase === 'opponent-turn') {
          // Subtle poised suspense rock while rival evaluates sealed odds
          oppShakeTiltZ += Math.sin(elapsed * 9.5) * 0.032;
          oppShakeY += (Math.sin(elapsed * 9.5) * 0.5 + 0.5) * 0.022;
        }
      }

      // --- Cup Target Lift States ---
      const wantPlrLift = !isShaking && (s.phase === 'revealed' || (s.phase !== 'idle' && s.cupPeeking));
      const wantOppLift = !isShaking && s.phase === 'revealed';

      const liftSpeed = reducedMotion ? 18 : isShaking ? 22 : 5.4;
      const liftStep = 1 - Math.exp(-dt * liftSpeed);
      s.playerLiftT += ((wantPlrLift ? 1 : 0) - s.playerLiftT) * liftStep;
      s.oppLiftT += ((wantOppLift ? 1 : 0) - s.oppLiftT) * liftStep;

      if (Math.abs(s.playerLiftT - (wantPlrLift ? 1 : 0)) < 0.001) {
        s.playerLiftT = wantPlrLift ? 1 : 0;
      }
      if (Math.abs(s.oppLiftT - (wantOppLift ? 1 : 0)) < 0.001) {
        s.oppLiftT = wantOppLift ? 1 : 0;
      }

      applyCupTransform(
        oppCupGroup,
        oppCupShadow,
        oppCupShadowMat,
        oppSealedPos,
        oppRestPose,
        s.oppLiftT,
        oppShakeX,
        oppShakeY,
        oppShakeZ,
        oppShakeTiltX,
        oppShakeTiltZ,
      );

      applyCupTransform(
        plrCupGroup,
        plrCupShadow,
        plrCupShadowMat,
        plrSealedPos,
        plrRestPose,
        s.playerLiftT,
        plrShakeX,
        plrShakeY,
        plrShakeZ,
        plrShakeTiltX,
        plrShakeTiltZ,
      );

      // --- Update All 10 Physical 3D Beveled Dice ---
      const updateRow = (
        slots: DieAnimSlot[],
        values: readonly number[],
        liftT: number,
        rollStartMs: number,
        matLibrary: {
          normal: THREE.Material[];
          matched: THREE.Material[];
          dimmed: THREE.Material[];
        },
        phaseOffset: number,
      ) => {
        const spreadT = smoothstep(0.08, 0.72, liftT);
        const visible = liftT > 0.05;
        const showdownReady = s.phase === 'revealed' && liftT > 0.55 && s.challengedFace !== null;

        for (let i = 0; i < 5; i += 1) {
          const slot = slots[i];
          const faceVal = clampDieFace(values[i]);
          const isMatched = showdownReady && faceVal === s.challengedFace;
          const isDimmed = showdownReady && faceVal !== s.challengedFace;

          const desiredMatState: 'normal' | 'matched' | 'dimmed' = isMatched
            ? 'matched'
            : isDimmed
              ? 'dimmed'
              : 'normal';
          if (slot.matState !== desiredMatState) {
            slot.matState = desiredMatState;
            slot.mesh.material = matLibrary[desiredMatState];
          }

          slot.mesh.visible = visible;
          slot.shadow.visible = visible;

          if (!visible) {
            slot.haloMat.opacity = 0;
            slot.halo.visible = false;
            continue;
          }

          // Smooth roll-out tumble upon fresh roll / showdown reveal, landing on EXACT rolled face
          const rollDuration = reducedMotion ? 160 : 540;
          const localRollT = (now - rollStartMs - i * 28) / rollDuration;
          const rollingOut = localRollT > 0 && localRollT < 1 && !reducedMotion;

          buildTargetDieQuat(faceVal, slot.yawOffset, slot.targetQuat);
          let tumbleHop = 0;
          if (rollingOut) {
            const ease = 1 - Math.pow(1 - localRollT, 3.0);
            const remainingAngle = (1 - ease) * Math.PI * 3.0;
            spinQuat.setFromAxisAngle(slot.tumbleAxis, remainingAngle);
            slot.mesh.quaternion.copy(slot.targetQuat).multiply(spinQuat);
            tumbleHop =
              localRollT < 0.78
                ? Math.sin((localRollT / 0.78) * Math.PI) * 0.22
                : Math.sin(((localRollT - 0.78) / 0.22) * Math.PI) * 0.04;
          } else {
            slot.mesh.quaternion.copy(slot.targetQuat);
          }

          // Showdown visual clarity: matched dice gently elevate above the baize with golden pedestal ring
          const targetElev = isMatched
            ? 0.19 + (reducedMotion ? 0 : Math.sin(elapsed * 2.6 + i * 0.9 + phaseOffset) * 0.022)
            : 0;

          tmpPos.lerpVectors(slot.sealedPos, slot.homePos, spreadT);
          const currentY = slot.mesh.position.y;
          const desiredY = DIE_HALF + tumbleHop + targetElev;
          const smoothY =
            rollingOut || spreadT < 0.98
              ? tmpPos.y + tumbleHop + targetElev
              : currentY + (desiredY - currentY) * (1 - Math.exp(-dt * 7.5));

          slot.mesh.position.set(tmpPos.x, smoothY, tmpPos.z);
          const sc = 0.68 + spreadT * 0.32;
          slot.mesh.scale.setScalar(sc);

          // Grounded die contact shadow reacting to lift/elevation
          const elevNorm = Math.max(0, Math.min(1, (smoothY - DIE_HALF) / 0.32));
          slot.shadow.position.set(tmpPos.x, 0.004, tmpPos.z);
          const shScale = sc * (1 - elevNorm * 0.28);
          slot.shadow.scale.set(shScale, shScale, 1);
          slot.shadowMat.opacity = spreadT * 0.56 * (1 - elevNorm * 0.48);

          // Architectural champagne-gold ring beneath matched dice
          const targetHaloOp = isMatched ? 0.82 : 0;
          slot.haloMat.opacity += (targetHaloOp - slot.haloMat.opacity) * (1 - Math.exp(-dt * 8));
          slot.halo.visible = slot.haloMat.opacity > 0.01;
          if (slot.halo.visible) {
            const pulse = reducedMotion ? 1 : 1 + Math.sin(elapsed * 2.8 + i * 0.7) * 0.035;
            slot.halo.scale.set(pulse, 1, pulse);
          }
        }
      };

      updateRow(oppDiceSlots, s.opponentDice, s.oppLiftT, s.oppDiceRevealStart, obsidianMats, 0);
      updateRow(plrDiceSlots, s.playerDice, s.playerLiftT, s.playerDiceRollStart, ivoryMats, 2.2);

      // Subtle showdown lighting modulation
      const targetSpot =
        s.phase === 'revealed' ? (s.outcome === 'win' ? 3.8 : 2.6) : 0.0;
      showdownSpot.intensity += (targetSpot - showdownSpot.intensity) * (1 - Math.exp(-dt * 5));

      const targetRim = s.phase === 'revealed' && s.outcome === 'win' ? 6.6 : 5.2;
      goldRim.intensity += (targetRim - goldRim.intensity) * (1 - Math.exp(-dt * 5));

      // Gentle luxury studio hover parallax
      const parX = reducedMotion ? 0 : s.smoothPointerX * 0.44;
      const parY = reducedMotion ? 0 : -s.smoothPointerY * 0.24;
      camera.position.set(parX, baseCamDist * 0.655 + parY, baseCamDist * 0.74);
      camera.lookAt(camLookTarget);

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('click', onCanvasClick);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();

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
        <LiarsDiceFallback
          phase={phase}
          playerDice={playerDice}
          opponentDice={opponentDice}
          cupPeeking={cupPeeking}
          challengedFace={challengedFace}
          onTogglePeek={onTogglePeek}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      aria-label="Interactive 3D Monte Carlo Liar's Dice Table with Sculpted Leather Cups and 10 Physical Dice"
      className={['relative select-none overflow-hidden', className ?? ''].join(' ')}
    />
  );
}

export default ThreeLiarsDiceStage;
