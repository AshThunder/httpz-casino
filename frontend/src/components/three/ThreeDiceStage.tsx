import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export interface ThreeDiceStageProps {
  /** Incrementing roll counter (> 0 triggers a dynamic 3D tumble throw) */
  rollTrigger: number;
  /** Whether a roll is currently decrypting / animating */
  rolling: boolean;
  /** Latest numeric roll (0.00..99.99) used to deterministically settle both die faces */
  rollValue: number | null;
  /** Outcome cue for subtle ambient rim light & pedestal feedback */
  outcome?: 'win' | 'loss' | null;
  /** Optional click callback (e.g. click dice to roll) */
  onDiceClick?: () => void;
  /** Optional container className */
  className?: string;
}

type DieStyle = 'ruby-amber' | 'obsidian';

interface DieFaceTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

const FACE_TEX_SIZE = 512;

// Standard casino die face indices matching RoundedBoxGeometry material groups:
// 0: +X (3), 1: -X (4), 2: +Y (5), 3: -Y (2), 4: +Z (6), 5: -Z (1)
const GROUP_PIPS: readonly [number, number, number, number, number, number] = [3, 4, 5, 2, 6, 1];

// Normalized pip coordinates in [0..1] for values 1..6
const PIP_LAYOUTS: Record<number, readonly [number, number][]> = {
  1: [[0.5, 0.5]],
  2: [
    [0.27, 0.27],
    [0.73, 0.73],
  ],
  3: [
    [0.26, 0.26],
    [0.5, 0.5],
    [0.74, 0.74],
  ],
  4: [
    [0.27, 0.27],
    [0.73, 0.27],
    [0.27, 0.73],
    [0.73, 0.73],
  ],
  5: [
    [0.26, 0.26],
    [0.74, 0.26],
    [0.5, 0.5],
    [0.26, 0.74],
    [0.74, 0.74],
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

// Exact local Euler rotations (XYZ) bringing each pip face onto +Z (toward camera)
const FACE_EULERS: Record<number, readonly [number, number, number]> = {
  1: [0, Math.PI, 0], // -Z -> +Z
  2: [-Math.PI / 2, 0, 0], // -Y -> +Z
  3: [0, -Math.PI / 2, 0], // +X -> +Z
  4: [0, Math.PI / 2, 0], // -X -> +Z
  5: [Math.PI / 2, 0, 0], // +Y -> +Z
  6: [0, 0, 0], // +Z -> +Z
};

function deriveDiePair(rollValue: number | null): [number, number] {
  if (rollValue === null || !Number.isFinite(rollValue)) return [6, 5];
  const intPart = Math.floor(Math.max(0, Math.min(99.99, rollValue)));
  const fracPart = Math.round((rollValue - intPart) * 100);
  const left = (intPart % 6) + 1;
  const right = ((fracPart + Math.floor(intPart / 6)) % 6) + 1;
  return [left, right];
}

function createTexCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = FACE_TEX_SIZE;
  c.height = FACE_TEX_SIZE;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function buildDieFaceTextures(
  pips: number,
  style: DieStyle,
  maxAnisotropy: number,
): DieFaceTextureSet {
  const [cCan, cCtx] = createTexCanvas();
  const [bCan, bCtx] = createTexCanvas();
  const [rCan, rCtx] = createTexCanvas();
  const [mCan, mCtx] = createTexCanvas();
  const [eCan, eCtx] = createTexCanvas();

  const S = FACE_TEX_SIZE;
  const H = S / 2;
  const isRuby = style === 'ruby-amber';

  // --- Base Face Surface ---
  if (isRuby) {
    // Translucent deep smoked ruby-amber casino crystal surface
    const grad = cCtx.createRadialGradient(H * 0.85, H * 0.8, 24, H, H, S * 0.72);
    grad.addColorStop(0, '#B8361E');
    grad.addColorStop(0.45, '#7E1A16');
    grad.addColorStop(0.82, '#4A0E12');
    grad.addColorStop(1, '#2B080B');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, S, S);

    // Subtle warm golden perimeter inner hairline bevel
    cCtx.strokeStyle = 'rgba(245, 184, 65, 0.24)';
    cCtx.lineWidth = 4;
    cCtx.strokeRect(36, 36, S - 72, S - 72);

    bCtx.fillStyle = '#B0B0B0';
    bCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#242424'; // glossy Lucite crystal (~0.14 roughness)
    rCtx.fillRect(0, 0, S, S);
    mCtx.fillStyle = '#141414'; // dielectric resin
    mCtx.fillRect(0, 0, S, S);
  } else {
    // Smoked volcanic obsidian carbon casino die
    const grad = cCtx.createRadialGradient(H * 0.82, H * 0.78, 20, H, H, S * 0.74);
    grad.addColorStop(0, '#222834');
    grad.addColorStop(0.55, '#13161E');
    grad.addColorStop(1, '#090B0E');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, S, S);

    // Precision machined gold corner brackets framing the obsidian face
    cCtx.strokeStyle = 'rgba(245, 184, 65, 0.36)';
    cCtx.lineWidth = 4;
    const m = 42;
    const arm = 36;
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

    bCtx.fillStyle = '#B8B8B8';
    bCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#565656'; // satin-polished obsidian (~0.34)
    rCtx.fillRect(0, 0, S, S);
    mCtx.fillStyle = '#383838';
    mCtx.fillRect(0, 0, S, S);
  }

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, S, S);

  // --- Gold-Inlaid Recessed Casino Pips ---
  const coords = PIP_LAYOUTS[pips] ?? PIP_LAYOUTS[1];
  const baseRadius = pips === 1 ? 56 : pips >= 5 ? 39 : 43;

  for (const [nx, ny] of coords) {
    const px = nx * S;
    const py = ny * S;
    const isCipherAce = !isRuby && pips === 1;

    // 1. Dark machined counter-bore shadow bevel around pip
    cCtx.fillStyle = isRuby ? 'rgba(28, 4, 6, 0.78)' : 'rgba(4, 5, 7, 0.88)';
    cCtx.beginPath();
    cCtx.arc(px, py, baseRadius + 7, 0, Math.PI * 2);
    cCtx.fill();

    // Recessed concavity in bump map
    const bumpGrad = bCtx.createRadialGradient(px, py, 2, px, py, baseRadius + 8);
    bumpGrad.addColorStop(0, '#181818');
    bumpGrad.addColorStop(0.72, '#343434');
    bumpGrad.addColorStop(0.92, '#787878');
    bumpGrad.addColorStop(1, '#B8B8B8');
    bCtx.fillStyle = bumpGrad;
    bCtx.beginPath();
    bCtx.arc(px, py, baseRadius + 8, 0, Math.PI * 2);
    bCtx.fill();

    if (isCipherAce) {
      // Signature Obsidian Ace: burnished gold bezel + faceted #2EE59D cipher diamond core
      const goldRing = cCtx.createLinearGradient(
        px - baseRadius,
        py - baseRadius,
        px + baseRadius,
        py + baseRadius,
      );
      goldRing.addColorStop(0, '#FFF3C4');
      goldRing.addColorStop(0.5, '#F5B841');
      goldRing.addColorStop(1, '#B4740E');

      cCtx.fillStyle = goldRing;
      cCtx.beginPath();
      cCtx.arc(px, py, baseRadius, 0, Math.PI * 2);
      cCtx.fill();

      cCtx.fillStyle = '#0D1714';
      cCtx.beginPath();
      cCtx.arc(px, py, baseRadius * 0.76, 0, Math.PI * 2);
      cCtx.fill();

      const d = baseRadius * 0.62;
      cCtx.fillStyle = '#2EE59D';
      cCtx.beginPath();
      cCtx.moveTo(px, py - d);
      cCtx.lineTo(px + d * 0.82, py);
      cCtx.lineTo(px, py + d);
      cCtx.lineTo(px - d * 0.82, py);
      cCtx.closePath();
      cCtx.fill();

      eCtx.fillStyle = '#2EE59D';
      eCtx.beginPath();
      eCtx.moveTo(px, py - d * 0.9);
      eCtx.lineTo(px + d * 0.72, py);
      eCtx.lineTo(px, py + d * 0.9);
      eCtx.lineTo(px - d * 0.72, py);
      eCtx.closePath();
      eCtx.fill();
    } else {
      // 24K Burnished Gold Inlaid Pip
      const pipGrad = cCtx.createRadialGradient(
        px - baseRadius * 0.28,
        py - baseRadius * 0.28,
        4,
        px,
        py,
        baseRadius,
      );
      pipGrad.addColorStop(0, '#FFF8DC');
      pipGrad.addColorStop(0.35, '#F9C95B');
      pipGrad.addColorStop(0.78, '#D89219');
      pipGrad.addColorStop(1, '#8F5808');

      cCtx.fillStyle = pipGrad;
      cCtx.beginPath();
      cCtx.arc(px, py, baseRadius, 0, Math.PI * 2);
      cCtx.fill();

      // Inner specular gold hairline rim
      cCtx.strokeStyle = 'rgba(255, 248, 214, 0.72)';
      cCtx.lineWidth = 2.5;
      cCtx.beginPath();
      cCtx.arc(px, py, baseRadius * 0.84, 0, Math.PI * 2);
      cCtx.stroke();

      // Subtle warm gold emissive gleam so inlaid pips read crisp even in motion
      eCtx.fillStyle = isRuby ? '#D89624' : '#8C6214';
      eCtx.beginPath();
      eCtx.arc(px, py, baseRadius * 0.85, 0, Math.PI * 2);
      eCtx.fill();
    }

    // Polished metallic gold roughness (~0.17) and high metalness (~0.96) inside pip
    rCtx.fillStyle = '#2A2A2A';
    rCtx.beginPath();
    rCtx.arc(px, py, baseRadius, 0, Math.PI * 2);
    rCtx.fill();

    mCtx.fillStyle = '#F6F6F6';
    mCtx.beginPath();
    mCtx.arc(px, py, baseRadius, 0, Math.PI * 2);
    mCtx.fill();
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

  const emissiveMap = new THREE.CanvasTexture(eCan);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap, metalnessMap, emissiveMap };
}

function buildShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.48, 'rgba(0, 0, 0, 0.34)');
  grad.addColorStop(0.84, 'rgba(0, 0, 0, 0.06)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Graceful 2D sculpted pair of casino dice when WebGL is unavailable */
function DiceStageFallback({
  faces,
  rolling,
  onDiceClick,
}: {
  faces: [number, number];
  rolling: boolean;
  onDiceClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onDiceClick}
      aria-label={`Casino dice showing ${faces[0]} and ${faces[1]}`}
      className={[
        'flex items-center justify-center gap-6 cursor-pointer transition-transform',
        rolling ? 'scale-105 animate-pulse' : '',
      ].join(' ')}
    >
      {faces.map((val, idx) => {
        const coords = PIP_LAYOUTS[val] ?? PIP_LAYOUTS[6];
        const isRuby = idx === 0;
        return (
          <div
            key={idx}
            className={[
              'relative h-20 w-20 sm:h-24 sm:w-24 rounded-2xl border shadow-[0_16px_32px_rgba(0,0,0,0.6)]',
              isRuby
                ? 'bg-gradient-to-br from-[#A6291A] via-[#6B1513] to-[#2B080A] border-[#F5B841]/45'
                : 'bg-gradient-to-br from-[#232935] via-[#13171F] to-[#090B0E] border-white/15',
            ].join(' ')}
          >
            {coords.map(([nx, ny], pIdx) => (
              <span
                key={pIdx}
                style={{ left: `${nx * 100}%`, top: `${ny * 100}%` }}
                className={[
                  'absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full',
                  !isRuby && val === 1
                    ? 'bg-[#34D399]'
                    : 'bg-gradient-to-br from-[#FFF3C4] via-[#F5B841] to-[#A66B0E]',
                ].join(' ')}
              />
            ))}
          </div>
        );
      })}
    </button>
  );
}

export function ThreeDiceStage({
  rollTrigger,
  rolling,
  rollValue,
  outcome = null,
  onDiceClick,
  className,
}: ThreeDiceStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const initialPair = deriveDiePair(rollValue);

  const animRef = useRef({
    rolling,
    outcome,
    tumbleActive: false,
    tumbleStart: 0,
    tumbleDuration: 680,
    lastTrigger: rollTrigger,
    pointerX: 0,
    pointerY: 0,
    smoothPointerX: 0,
    smoothPointerY: 0,
    dice: [
      {
        startEuler: new THREE.Euler(...FACE_EULERS[initialPair[0]]),
        endEuler: new THREE.Euler(...FACE_EULERS[initialPair[0]]),
        currentEuler: new THREE.Euler(...FACE_EULERS[initialPair[0]]),
        delayMs: 0,
      },
      {
        startEuler: new THREE.Euler(...FACE_EULERS[initialPair[1]]),
        endEuler: new THREE.Euler(...FACE_EULERS[initialPair[1]]),
        currentEuler: new THREE.Euler(...FACE_EULERS[initialPair[1]]),
        delayMs: 28,
      },
    ],
  });

  // Trigger synchronized dynamic 3D tumble whenever rollTrigger advances
  useEffect(() => {
    const s = animRef.current;
    s.rolling = rolling;
    s.outcome = outcome;

    if (rollTrigger > 0 && rollTrigger !== s.lastTrigger) {
      s.lastTrigger = rollTrigger;
      const [faceA, faceB] = deriveDiePair(rollValue);
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      const targets = [FACE_EULERS[faceA], FACE_EULERS[faceB]];
      const spinDirs = [
        [2, 2, 1],
        [-2, 2, -1],
      ] as const;

      for (let i = 0; i < 2; i++) {
        const d = s.dice[i];
        const [tx, ty, tz] = targets[i];
        d.startEuler.copy(d.currentEuler);
        if (reducedMotion) {
          d.endEuler.set(tx, ty, tz);
        } else {
          const [sx, sy, sz] = spinDirs[i];
          // Multiple brisk full turns + exact cardinal target orientation
          d.endEuler.set(
            tx + sx * Math.PI * 2,
            ty + sy * Math.PI * 2,
            tz + sz * Math.PI * 2,
          );
        }
      }

      s.tumbleDuration = reducedMotion ? 320 : 540;
      s.tumbleStart = performance.now();
      s.tumbleActive = true;
    }
  }, [rollTrigger, rolling, rollValue, outcome]);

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
    renderer.toneMappingExposure = 1.15;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 2.2, 0.1, 40);
    camera.position.set(0, 0.65, 6.4);
    camera.lookAt(0, -0.05, 0);

    // PMREM Studio Reflections via RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.05;
    roomEnv.dispose();
    pmrem.dispose();

    // Monaco Studio Lighting Rig: warm champagne key + cool fill + emerald cipher rim + warm ruby bounce
    const keyLight = new THREE.DirectionalLight(0xffe1a8, 2.25);
    keyLight.position.set(3.2, 4.8, 4.4);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x88b0d8, 0.72);
    fillLight.position.set(-4.0, 2.0, 3.0);
    scene.add(fillLight);

    const cipherRim = new THREE.PointLight(0x2ee59d, 4.2, 14, 1.5);
    cipherRim.position.set(2.8, 0.4, -2.5);
    scene.add(cipherRim);

    const rubyGlow = new THREE.PointLight(0xf59e38, 3.4, 12, 1.6);
    rubyGlow.position.set(-2.5, -0.9, -1.8);
    scene.add(rubyGlow);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const disposableTextures: THREE.Texture[] = [];
    const disposableMaterials: THREE.Material[] = [];

    const createFaceMaterials = (style: DieStyle): THREE.MeshPhysicalMaterial[] => {
      const isRuby = style === 'ruby-amber';
      return GROUP_PIPS.map((pips) => {
        const set = buildDieFaceTextures(pips, style, maxAnisotropy);
        disposableTextures.push(
          set.map,
          set.bumpMap,
          set.roughnessMap,
          set.metalnessMap,
          set.emissiveMap,
        );
        const mat = new THREE.MeshPhysicalMaterial({
          map: set.map,
          bumpMap: set.bumpMap,
          bumpScale: 0.055,
          roughnessMap: set.roughnessMap,
          roughness: 1.0,
          metalnessMap: set.metalnessMap,
          metalness: 1.0,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: set.emissiveMap,
          emissiveIntensity: isRuby ? 0.24 : 0.42,
          clearcoat: isRuby ? 1.0 : 0.9,
          clearcoatRoughness: isRuby ? 0.05 : 0.11,
          ior: 1.54,
          sheen: isRuby ? 0.35 : 0.12,
          sheenColor: new THREE.Color(isRuby ? 0xffb347 : 0x2ee59d),
          transparent: isRuby,
          opacity: isRuby ? 0.9 : 1.0,
          depthWrite: true,
          envMapIntensity: isRuby ? 1.55 : 1.45,
        });
        disposableMaterials.push(mat);
        return mat;
      });
    };

    const dieGeo = new RoundedBoxGeometry(1.16, 1.16, 1.16, 5, 0.17);
    const coreGeo = new RoundedBoxGeometry(0.84, 0.84, 0.84, 3, 0.14);
    const shadowGeo = new THREE.PlaneGeometry(2.15, 2.15);
    const shadowTex = buildShadowTexture();
    disposableTextures.push(shadowTex);

    // --- Left Die: Translucent Ruby-Amber Crystal ---
    const leftAnchor = new THREE.Group();
    const leftBaseX = -1.16;
    const baseY = -0.06;
    leftAnchor.position.set(leftBaseX, baseY, 0);
    // Heroic 3/4 showcase angle toward camera
    leftAnchor.rotation.set(0.24, 0.34, -0.05);
    scene.add(leftAnchor);

    const leftDieSpin = new THREE.Group();
    leftAnchor.add(leftDieSpin);

    const rubyCoreMat = new THREE.MeshStandardMaterial({
      color: 0xb82216,
      emissive: 0xa82e0a,
      emissiveIntensity: 1.05,
      roughness: 0.24,
      metalness: 0.15,
    });
    disposableMaterials.push(rubyCoreMat);
    const rubyCoreMesh = new THREE.Mesh(coreGeo, rubyCoreMat);
    rubyCoreMesh.name = 'rubyDieInnerCore';
    leftDieSpin.add(rubyCoreMesh);

    const leftDieMesh = new THREE.Mesh(dieGeo, createFaceMaterials('ruby-amber'));
    leftDieMesh.name = 'rubyAmberCasinoDie';
    leftDieSpin.add(leftDieMesh);

    // --- Right Die: Machined Obsidian Carbon & Gold Cipher ---
    const rightAnchor = new THREE.Group();
    const rightBaseX = 1.16;
    rightAnchor.position.set(rightBaseX, baseY, 0);
    rightAnchor.rotation.set(0.24, -0.34, 0.05);
    scene.add(rightAnchor);

    const rightDieSpin = new THREE.Group();
    rightAnchor.add(rightDieSpin);

    const rightDieMesh = new THREE.Mesh(dieGeo, createFaceMaterials('obsidian'));
    rightDieMesh.name = 'obsidianCipherDie';
    rightDieSpin.add(rightDieMesh);

    // Twin Dynamic Contact Shadows
    const leftShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.68,
    });
    const rightShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.68,
    });
    disposableMaterials.push(leftShadowMat, rightShadowMat);

    const leftShadow = new THREE.Mesh(shadowGeo, leftShadowMat);
    leftShadow.rotation.x = -Math.PI / 2;
    leftShadow.position.set(leftBaseX, -1.04, 0);
    scene.add(leftShadow);

    const rightShadow = new THREE.Mesh(shadowGeo, rightShadowMat);
    rightShadow.rotation.x = -Math.PI / 2;
    rightShadow.position.set(rightBaseX, -1.04, 0);
    scene.add(rightShadow);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      const aspect = w / h;
      camera.aspect = aspect;
      // Keep both dice framed with generous tumble headroom across wide & compact viewports
      camera.position.z = aspect < 1.9 ? 6.2 / Math.max(0.68, aspect / 1.9) : 6.1;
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
    const anchors = [leftAnchor, rightAnchor] as const;
    const spinners = [leftDieSpin, rightDieSpin] as const;
    const shadows = [leftShadow, rightShadow] as const;
    const shadowMats = [leftShadowMat, rightShadowMat] as const;
    const baseXs = [leftBaseX, rightBaseX] as const;
    const baseTiltYs = [0.34, -0.34] as const;
    const baseTiltZs = [-0.05, 0.05] as const;

    let rafId: number | null = null;
    const startClock = performance.now();
    let prevTime = startClock;

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      const elapsed = (now - startClock) / 1000;
      const reducedMotion = Boolean(reducedMotionQuery?.matches);
      const s = animRef.current;

      const damp = 1 - Math.exp(-dt * 7.5);
      s.smoothPointerX += (s.pointerX - s.smoothPointerX) * damp;
      s.smoothPointerY += (s.pointerY - s.smoothPointerY) * damp;

      let stillTumbling = false;

      for (let i = 0; i < 2; i++) {
        const d = s.dice[i];
        let yOffset = 0;
        let xSpread = 0;

        if (s.tumbleActive) {
          const localElapsed = now - s.tumbleStart - d.delayMs;
          const rawT = localElapsed / s.tumbleDuration;

          if (rawT <= 0) {
            stillTumbling = true;
          } else if (rawT < 1) {
            stillTumbling = true;
            const t = rawT;
            const ease = 1 - Math.pow(1 - t, 3.1);

            d.currentEuler.set(
              d.startEuler.x + (d.endEuler.x - d.startEuler.x) * ease,
              d.startEuler.y + (d.endEuler.y - d.startEuler.y) * ease,
              d.startEuler.z + (d.endEuler.z - d.startEuler.z) * ease,
            );

            if (!reducedMotion) {
              if (t < 0.84) {
                const arcT = t / 0.84;
                yOffset = Math.sin(arcT * Math.PI) * 0.74;
              } else {
                const bounceT = (t - 0.84) / 0.16;
                yOffset = Math.sin(bounceT * Math.PI) * 0.09;
              }
              xSpread = Math.sin(t * Math.PI) * (i === 0 ? -0.22 : 0.22);
            }
          } else {
            // Canonicalize finished rotation to exact cardinal face angles
            const wrap = (a: number) =>
              Math.round(a / (Math.PI / 2)) * (Math.PI / 2) % (Math.PI * 2);
            d.currentEuler.set(
              wrap(d.endEuler.x),
              wrap(d.endEuler.y),
              wrap(d.endEuler.z),
            );
          }
        } else if (!reducedMotion) {
          // Subtle out-of-phase luxury studio float
          const phase = i === 0 ? 0 : 1.85;
          yOffset = Math.sin(elapsed * 1.55 + phase) * 0.068;
        }

        spinners[i].rotation.copy(d.currentEuler);
        anchors[i].position.set(baseXs[i] + xSpread, baseY + yOffset, 0);

        const idleTiltX = !s.tumbleActive && !reducedMotion
          ? Math.sin(elapsed * 1.1 + i * 2.1) * 0.04 + s.smoothPointerY * 0.14
          : 0;
        const idleTiltY = !s.tumbleActive && !reducedMotion
          ? Math.cos(elapsed * 0.9 + i * 1.7) * 0.06 + s.smoothPointerX * 0.22
          : 0;
        anchors[i].rotation.set(0.24 + idleTiltX, baseTiltYs[i] + idleTiltY, baseTiltZs[i]);

        const liftNorm = Math.max(0, Math.min(1, yOffset / 0.74));
        const shScale = 1 - liftNorm * 0.34;
        shadows[i].position.x = baseXs[i] + xSpread;
        shadows[i].scale.set(shScale, shScale, 1);
        shadowMats[i].opacity = 0.68 * (1 - liftNorm * 0.52);
      }

      if (s.tumbleActive && !stillTumbling) {
        s.tumbleActive = false;
      }

      // Reactive cipher rim light based on roll outcome
      if (s.rolling) {
        cipherRim.intensity = 5.4;
        rubyGlow.intensity = 4.6;
      } else if (s.outcome === 'win') {
        cipherRim.intensity = 6.4;
        rubyGlow.intensity = 4.0;
      } else if (s.outcome === 'loss') {
        cipherRim.intensity = 2.6;
        rubyGlow.intensity = 3.2;
      } else {
        cipherRim.intensity = 4.2;
        rubyGlow.intensity = 3.4;
      }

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

      dieGeo.dispose();
      coreGeo.dispose();
      shadowGeo.dispose();

      for (const mat of disposableMaterials) {
        mat.dispose();
      }
      for (const tex of disposableTextures) {
        tex.dispose();
      }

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
        <DiceStageFallback
          faces={deriveDiePair(rollValue)}
          rolling={rolling}
          onDiceClick={onDiceClick}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      role={onDiceClick ? 'button' : undefined}
      tabIndex={onDiceClick ? 0 : undefined}
      aria-label="Interactive 3D PBR Casino Dice Stage"
      onClick={onDiceClick}
      onKeyDown={(e) => {
        if (onDiceClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onDiceClick();
        }
      }}
      className={[
        'relative select-none overflow-hidden',
        onDiceClick ? 'cursor-pointer' : '',
        className ?? '',
      ].join(' ')}
    />
  );
}

export default ThreeDiceStage;
