import { useEffect, useRef } from 'react';

export type BurstVariant = 'win' | 'big-win' | 'loss';

export interface ThreeWinBurstProps {
  /** Incrementing numeric key (> 0) that triggers a fresh particle burst whenever it changes */
  triggerKey: number;
  /** Enables a larger, multi-wave celebration burst for big wins or high multipliers */
  big?: boolean;
  /** Outcome choreography variant (defaults to 'win'; big=true upgrades 'win' to 'big-win') */
  variant?: BurstVariant;
  /** Optional normalized origin [0..1, 0..1] inside the container (defaults to { x: 0.5, y: 0.46 }) */
  origin?: { x: number; y: number };
  /** Optional extra className for positioning/z-index customization */
  className?: string;
}

type ParticleShape = 'foil' | 'ribbon' | 'diamond' | 'star4' | 'shred' | 'ash-ribbon';

interface ConfettiSwatch {
  readonly color: string;
  readonly backColor: string;
  readonly highlight: string;
  readonly metallic: number;
}

interface BurstParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  aspect: number;
  age: number;
  life: number;
  tiltX: number;
  tiltY: number;
  spin: number;
  vTiltX: number;
  vTiltY: number;
  vSpin: number;
  flutterPhase: number;
  flutterFreq: number;
  flutterAmp: number;
  quadDrag: number;
  linearDrag: number;
  gravity: number;
  shape: ParticleShape;
  color: string;
  backColor: string;
  highlight: string;
  metallic: number;
  shapeSeed: number;
  baseAlpha: number;
}

interface VignetteState {
  age: number;
  life: number;
  peakAlpha: number;
  rgbEdge: string;
  rgbMid: string;
  innerStop: number;
  attackRatio: number;
}

interface GlintState {
  age: number;
  life: number;
  x: number;
  y: number;
  radius: number;
  peakAlpha: number;
}

const MAX_PARTICLES = 220;

// Swiss luxury celebratory palette: champagne gold, gold leaf, brushed bronze, porcelain ivory, emerald foil, rose-gold
const WIN_SWATCHES: readonly ConfettiSwatch[] = [
  { color: '#E6B23C', backColor: '#9B6F1B', highlight: '#FFF3D1', metallic: 0.96 }, // champagne gold (weighted x2)
  { color: '#E6B23C', backColor: '#9B6F1B', highlight: '#FFF3D1', metallic: 0.96 },
  { color: '#F7E3B5', backColor: '#C5A055', highlight: '#FFFFFF', metallic: 1.0 },  // bright gold leaf (weighted x2)
  { color: '#F7E3B5', backColor: '#C5A055', highlight: '#FFFFFF', metallic: 1.0 },
  { color: '#C5932C', backColor: '#7D5814', highlight: '#F3D796', metallic: 0.88 }, // brushed bronze
  { color: '#F4F5F7', backColor: '#B3BAC8', highlight: '#FFFFFF', metallic: 0.74 }, // crisp porcelain ivory
  { color: '#34D399', backColor: '#197D5A', highlight: '#C2FDE4', metallic: 0.92 }, // refined emerald foil
  { color: '#E4B39A', backColor: '#9B684F', highlight: '#FFF0E6', metallic: 0.86 }, // subtle rose-gold
];

// Wave 2 top-curtain shower emphasizes gleaming gold leaf & emerald foil
const BIG_WIN_SHOWER_SWATCHES: readonly ConfettiSwatch[] = [
  { color: '#F7E3B5', backColor: '#C5A055', highlight: '#FFFFFF', metallic: 1.0 },
  { color: '#E6B23C', backColor: '#9B6F1B', highlight: '#FFF3D1', metallic: 0.98 },
  { color: '#E6B23C', backColor: '#9B6F1B', highlight: '#FFF3D1', metallic: 0.98 },
  { color: '#34D399', backColor: '#197D5A', highlight: '#C2FDE4', metallic: 0.94 },
  { color: '#34D399', backColor: '#197D5A', highlight: '#C2FDE4', metallic: 0.94 },
  { color: '#C5932C', backColor: '#7D5814', highlight: '#F3D796', metallic: 0.88 },
  { color: '#F4F5F7', backColor: '#B3BAC8', highlight: '#FFFFFF', metallic: 0.76 },
];

// Note: Loss variant uses the subtle dark-crimson edge vignette pulse only (no falling confetti particles).

function createSeededRng(seed: number): () => number {
  let state = (seed * 1664525 + 1013904223) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createEmptyParticle(): BurstParticle {
  return {
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    size: 6,
    aspect: 1.6,
    age: 0,
    life: 2,
    tiltX: 0,
    tiltY: 0,
    spin: 0,
    vTiltX: 0,
    vTiltY: 0,
    vSpin: 0,
    flutterPhase: 0,
    flutterFreq: 3,
    flutterAmp: 36,
    quadDrag: 0.0028,
    linearDrag: 0.72,
    gravity: 165,
    shape: 'foil',
    color: '#E6B23C',
    backColor: '#9B6F1B',
    highlight: '#FFF3D1',
    metallic: 0.9,
    shapeSeed: 0.5,
    baseAlpha: 0.95,
  };
}

/**
 * Allocates up to `count` particle slots from the fixed pool.
 * Prefers inactive slots first; if the pool is saturated by rapid consecutive rounds,
 * recycles the oldest (highest normalized age) active particles cleanly.
 */
function acquireSlots(pool: BurstParticle[], count: number): BurstParticle[] {
  const chosen: BurstParticle[] = [];
  for (let i = 0; i < pool.length && chosen.length < count; i++) {
    if (!pool[i].active) {
      chosen.push(pool[i]);
    }
  }
  if (chosen.length >= count) return chosen;

  const remaining = count - chosen.length;
  const activeIndices: number[] = [];
  for (let i = 0; i < pool.length; i++) {
    if (pool[i].active) activeIndices.push(i);
  }
  activeIndices.sort((a, b) => pool[b].age / pool[b].life - pool[a].age / pool[a].life);
  for (let i = 0; i < Math.min(remaining, activeIndices.length); i++) {
    chosen.push(pool[activeIndices[i]]);
  }
  return chosen;
}

function pickWinShape(roll: number): ParticleShape {
  if (roll < 0.46) return 'foil';
  if (roll < 0.72) return 'ribbon';
  if (roll < 0.89) return 'diamond';
  return 'star4';
}

/**
 * High-DPI 60fps 2D Canvas outcome celebration & defeat confetti engine.
 * Zero Three.js dependency so importing it into shared frames (e.g. GameStageFrame)
 * keeps Lobby and non-3D game bundles lean while delivering tactile 3D tumbling foil,
 * curved streamers, faceted diamonds, micro-stars, and somber defeat cascades.
 */
export function ThreeWinBurst({
  triggerKey,
  big = false,
  variant = 'win',
  origin,
  className,
}: ThreeWinBurstProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const poolRef = useRef<BurstParticle[] | null>(null);
  const rafRef = useRef<number | null>(null);
  const timersRef = useRef<Set<number>>(new Set());
  const lastFrameRef = useRef<number>(0);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const prevTriggerRef = useRef<number>(0);

  const vignetteRef = useRef<VignetteState>({
    age: 1,
    life: 0.42,
    peakAlpha: 0,
    rgbEdge: '230, 178, 60',
    rgbMid: '247, 227, 181',
    innerStop: 0.45,
    attackRatio: 0.18,
  });

  const glintRef = useRef<GlintState>({
    age: 1,
    life: 0.3,
    x: 0,
    y: 0,
    radius: 0,
    peakAlpha: 0,
  });

  if (poolRef.current === null) {
    poolRef.current = Array.from({ length: MAX_PARTICLES }, createEmptyParticle);
  }

  const clearPendingTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current.clear();
  };

  const syncCanvasSize = () => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const rect = container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    sizeRef.current = { w, h, dpr };

    const targetW = Math.floor(w * dpr);
    const targetH = Math.floor(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
  };

  // Shared 60fps simulation & renderer loop (auto-stops when all particles and vignettes expire)
  const tickRef = useRef<(now: number) => void>(() => {});
  tickRef.current = (now: number) => {
    const canvas = canvasRef.current;
    const pool = poolRef.current;
    if (!canvas || !pool) {
      rafRef.current = null;
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      rafRef.current = null;
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameRef.current) / 1000));
    lastFrameRef.current = now;

    const { w: cw, h: ch, dpr } = sizeRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    let anyAlive = false;

    // 1. Subtle radial perimeter vignette (warm gold highlight on big-win / win, crimson edge pulse on loss)
    const vig = vignetteRef.current;
    if (vig.age < vig.life && vig.peakAlpha > 0) {
      vig.age += dt;
      if (vig.age < vig.life) {
        anyAlive = true;
      }
      const progress = Math.min(1, vig.age / vig.life);
      let envelope: number;
      if (progress < vig.attackRatio) {
        const rise = progress / vig.attackRatio;
        envelope = Math.sin(rise * Math.PI * 0.5);
      } else {
        const decay = (progress - vig.attackRatio) / (1 - vig.attackRatio);
        envelope = Math.pow(1 - decay, 2.15);
      }
      const alpha = vig.peakAlpha * Math.max(0, envelope);
      if (alpha > 0.002 && cw > 0 && ch > 0) {
        const cx = cw * 0.5;
        const cy = ch * 0.5;
        const outerR = Math.hypot(cx, cy);
        const innerR = outerR * vig.innerStop;
        const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
        grad.addColorStop(0, `rgba(${vig.rgbEdge}, 0)`);
        grad.addColorStop(0.55, `rgba(${vig.rgbMid}, ${(alpha * 0.28).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${vig.rgbEdge}, ${alpha.toFixed(3)})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, cw, ch);
      }
    }

    // 2. Soft warm center radiance glint (wins only)
    const glint = glintRef.current;
    if (glint.age < glint.life && glint.peakAlpha > 0) {
      glint.age += dt;
      if (glint.age < glint.life) {
        anyAlive = true;
      }
      const progress = Math.min(1, glint.age / glint.life);
      const alpha = (1 - progress) * (1 - progress) * glint.peakAlpha;
      if (alpha > 0.002) {
        const r = glint.radius * (0.48 + progress * 0.68);
        const grad = ctx.createRadialGradient(glint.x, glint.y, 0, glint.x, glint.y, r);
        grad.addColorStop(0, `rgba(247, 227, 181, ${alpha.toFixed(3)})`);
        grad.addColorStop(0.5, `rgba(230, 178, 60, ${(alpha * 0.42).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(230, 178, 60, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(glint.x, glint.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. 3D tumbling confetti, streamers, diamonds, micro-stars & defeat shreds
    const angDamp = Math.pow(0.992, dt * 60);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = pool[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      // Update 3D tumble orientation & horizontal air-flutter phase
      p.tiltX += p.vTiltX * dt;
      p.tiltY += p.vTiltY * dt;
      p.spin += p.vSpin * dt;
      p.vSpin *= angDamp;
      p.flutterPhase += p.flutterFreq * dt;

      // Quadratic aerodynamic air drag + linear viscous damping modulated by face flatness
      const cosX = Math.cos(p.tiltX);
      const cosY = Math.cos(p.tiltY);
      const sinX = Math.sin(p.tiltX);
      const sinY = Math.sin(p.tiltY);

      const faceFlatness = 0.72 + 0.56 * Math.abs(cosX);
      const speed = Math.hypot(p.vx, p.vy);
      const dragStep = Math.min(0.82, (p.quadDrag * speed * faceFlatness + p.linearDrag) * dt);
      p.vx -= p.vx * dragStep;
      p.vy -= p.vy * dragStep;

      // Gravity with gentle buoyant lift variation as foil flips broadside
      const liftMod = 1 - (faceFlatness - 1) * 0.16;
      p.vy += p.gravity * liftMod * dt;

      // Sinusoidal horizontal air-flutter drift + subtle tilt-coupled lateral glide
      const flutterVx =
        Math.sin(p.flutterPhase) * p.flutterAmp +
        sinY * cosX * p.flutterAmp * 0.3;

      p.x += (p.vx + flutterVx) * dt;
      p.y += p.vy * dt;

      // Cull particles once fully past the visible stage bounds
      if ((p.y > ch + 48 && p.vy > 0) || p.x < -72 || p.x > cw + 72) {
        p.active = false;
        continue;
      }

      anyAlive = true;

      const t = p.age / p.life;
      const fadeIn = Math.min(1, p.age / 0.065);
      const fadeOut = t < 0.7 ? 1 : 1 - Math.pow((t - 0.7) / 0.3, 1.85);
      const alpha = Math.max(0, fadeIn * fadeOut) * p.baseAlpha;
      if (alpha <= 0.01) continue;

      const facing = cosX * cosY;
      const absFacing = Math.abs(facing);
      const baseColor = facing >= 0 ? p.color : p.backColor;

      // Specular metallic sheen as the piece's face sweeps through overhead key-light angle
      const faceSheen =
        Math.pow(Math.max(0, 1 - Math.abs(absFacing - 0.85) * 3.8), 2) * p.metallic;
      const edgeGlint = absFacing < 0.18 ? (1 - absFacing / 0.18) * p.metallic * 0.72 : 0;
      const sheen = Math.min(1, faceSheen + edgeGlint);

      const s = p.size * (1 - t * 0.14);

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin);
      ctx.globalAlpha = alpha;

      if (p.shape === 'foil') {
        const sx = Math.max(0.14, Math.abs(cosY));
        const sy = Math.max(0.14, Math.abs(cosX));
        const skew = sinX * sinY * 0.34;
        ctx.transform(sx, skew * sy, skew * sx, sy, 0, 0);

        const wRect = s * p.aspect;
        const hRect = s * 0.88;
        const hw = wRect * 0.5;
        const hh = hRect * 0.5;

        ctx.fillStyle = baseColor;
        ctx.fillRect(-hw, -hh, wRect, hRect);

        // Specular metallic sheen band across the foil face
        if (sheen > 0.08) {
          ctx.beginPath();
          ctx.moveTo(-hw, -hh);
          ctx.lineTo(hw * 0.65, -hh);
          ctx.lineTo(-hw * 0.35, hh);
          ctx.lineTo(-hw, hh);
          ctx.closePath();
          ctx.fillStyle = p.highlight;
          ctx.globalAlpha = alpha * sheen * 0.85;
          ctx.fill();
        }
      } else if (p.shape === 'ribbon') {
        const len = s * 2.9;
        const hl = len * 0.5;
        const waveSign = p.shapeSeed > 0.5 ? 1 : -1;
        const wave = sinX * s * 0.76 * waveSign;
        const thick = Math.max(0.95, s * 0.44 * (0.24 + 0.76 * Math.abs(cosY)));
        const midThick = Math.max(0.6, thick * (0.45 + 0.55 * absFacing));

        ctx.beginPath();
        ctx.moveTo(-hl, -thick * 0.5);
        ctx.bezierCurveTo(-hl * 0.35, wave - midThick, hl * 0.35, -wave - midThick, hl, -thick * 0.38);
        ctx.lineTo(hl, thick * 0.38);
        ctx.bezierCurveTo(hl * 0.35, -wave + midThick, -hl * 0.35, wave + midThick, -hl, thick * 0.5);
        ctx.closePath();
        ctx.fillStyle = baseColor;
        ctx.fill();

        if (sheen > 0.1) {
          ctx.beginPath();
          ctx.moveTo(-hl * 0.85, 0);
          ctx.bezierCurveTo(-hl * 0.32, wave * 0.85, hl * 0.32, -wave * 0.85, hl * 0.85, 0);
          ctx.strokeStyle = p.highlight;
          ctx.lineWidth = Math.max(0.75, midThick * 0.5);
          ctx.lineCap = 'round';
          ctx.globalAlpha = alpha * sheen * 0.82;
          ctx.stroke();
        }
      } else if (p.shape === 'diamond') {
        const hw = s * 0.66 * Math.max(0.22, Math.abs(cosY));
        const hh = s * 1.12 * Math.max(0.32, Math.abs(cosX));

        ctx.beginPath();
        ctx.moveTo(0, -hh);
        ctx.lineTo(hw, 0);
        ctx.lineTo(0, hh);
        ctx.lineTo(-hw, 0);
        ctx.closePath();
        ctx.fillStyle = baseColor;
        ctx.fill();

        // Faceted upper specular crown
        ctx.beginPath();
        ctx.moveTo(0, -hh);
        ctx.lineTo(hw, 0);
        ctx.lineTo(0, -hh * 0.06);
        ctx.closePath();
        ctx.fillStyle = p.highlight;
        ctx.globalAlpha = alpha * (0.28 + sheen * 0.62);
        ctx.fill();

        // Lower shadowed pavilion facet
        ctx.beginPath();
        ctx.moveTo(0, hh);
        ctx.lineTo(-hw, 0);
        ctx.lineTo(0, hh * 0.06);
        ctx.closePath();
        ctx.fillStyle = p.backColor;
        ctx.globalAlpha = alpha * 0.42;
        ctx.fill();
      } else if (p.shape === 'star4') {
        const twinkle = 0.68 + 0.32 * absFacing;
        const outer = s * 1.18 * twinkle;
        const inner = s * 0.22;

        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const r = k % 2 === 0 ? outer : inner;
          const a = (k * Math.PI) / 4;
          const px = Math.cos(a) * r;
          const py = Math.sin(a) * r;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = sheen > 0.24 ? p.highlight : p.color;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 0, Math.max(0.8, inner * 0.85), 0, Math.PI * 2);
        ctx.fillStyle = p.highlight;
        ctx.globalAlpha = alpha * 0.85;
        ctx.fill();
      } else if (p.shape === 'shred') {
        // Fractured angular defeat confetti shred with asymmetric torn bevel
        const sx = Math.max(0.16, Math.abs(cosY));
        const sy = Math.max(0.16, Math.abs(cosX));
        const skew = sinX * sinY * 0.36;
        ctx.transform(sx, skew * sy, skew * sx, sy, 0, 0);

        const hw = s * p.aspect * 0.5;
        const hh = s * 0.48;
        const notch = (p.shapeSeed - 0.5) * hw * 0.7;

        ctx.beginPath();
        ctx.moveTo(-hw, -hh * 0.82);
        ctx.lineTo(hw * 0.72, -hh);
        ctx.lineTo(hw, hh * 0.42);
        ctx.lineTo(notch, hh);
        ctx.lineTo(-hw * 0.86, hh * 0.64);
        ctx.closePath();
        ctx.fillStyle = baseColor;
        ctx.fill();

        if (p.metallic < 0.2) {
          // Crisp architectural slate rim catchlight so dark obsidian shards remain legible on dark felt
          ctx.strokeStyle = 'rgba(154, 168, 194, 0.34)';
          ctx.lineWidth = 0.75;
          ctx.stroke();
        } else if (sheen > 0.1) {
          ctx.beginPath();
          ctx.moveTo(-hw, -hh * 0.82);
          ctx.lineTo(hw * 0.72, -hh);
          ctx.lineTo(notch, hh);
          ctx.closePath();
          ctx.fillStyle = p.highlight;
          ctx.globalAlpha = alpha * sheen * 0.52;
          ctx.fill();
        }
      } else {
        // Falling somber ash-ribbon (tapered drooping strip)
        const len = s * 2.45;
        const hl = len * 0.5;
        const bowSign = p.shapeSeed > 0.5 ? 1 : -1;
        const bow = sinX * s * 0.44 * bowSign;
        const thick = Math.max(0.85, s * 0.32 * (0.28 + 0.72 * Math.abs(cosY)));

        ctx.beginPath();
        ctx.moveTo(-hl, 0);
        ctx.quadraticCurveTo(0, bow - thick, hl, 0);
        ctx.quadraticCurveTo(0, bow + thick, -hl, 0);
        ctx.closePath();
        ctx.fillStyle = baseColor;
        ctx.fill();

        if (p.metallic < 0.2) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.26)';
          ctx.lineWidth = 0.65;
          ctx.stroke();
        } else if (sheen > 0.14) {
          ctx.strokeStyle = p.highlight;
          ctx.lineWidth = 0.7;
          ctx.globalAlpha = alpha * sheen * 0.5;
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    if (anyAlive) {
      rafRef.current = window.requestAnimationFrame((nextNow) => tickRef.current(nextNow));
    } else {
      ctx.clearRect(0, 0, cw, ch);
      rafRef.current = null;
    }
  };

  const ensureLoopRunning = () => {
    if (rafRef.current === null) {
      lastFrameRef.current = performance.now();
      rafRef.current = window.requestAnimationFrame((now) => tickRef.current(now));
    }
  };

  // Keep canvas sized cleanly to parent with high-DPI backing buffer and clean up on unmount
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    syncCanvasSize();
    const ro = new ResizeObserver(syncCanvasSize);
    ro.observe(container);

    return () => {
      ro.disconnect();
      clearPendingTimers();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  // Spawn choreography whenever triggerKey increments (> 0)
  useEffect(() => {
    if (triggerKey <= 0 || triggerKey === prevTriggerRef.current) return;
    prevTriggerRef.current = triggerKey;

    const canvas = canvasRef.current;
    const pool = poolRef.current;
    if (!canvas || !pool) return;

    // Cancel any queued Wave 2 timers from an earlier trigger before starting a fresh outcome
    clearPendingTimers();

    if (sizeRef.current.w <= 1 || sizeRef.current.h <= 1) {
      syncCanvasSize();
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const resolvedVariant: BurstVariant =
      variant === 'loss'
        ? 'loss'
        : variant === 'big-win' || big
          ? 'big-win'
          : 'win';

    const w = sizeRef.current.w || 640;
    const h = sizeRef.current.h || 480;
    const ox = (origin?.x ?? 0.5) * w;
    const oy = (origin?.y ?? 0.46) * h;

    // Scale-invariant trajectory factor anchored to a 600px tall stage
    const trajScale = Math.max(0.55, Math.min(1.45, h / 600));
    const sizeScale = Math.max(0.76, Math.min(1.28, Math.min(w, h) / 480));
    const aspectBoost = Math.max(0.75, Math.min(1.32, (w / Math.max(1, h)) * 0.78));

    // Configure subtle vignette & glint envelopes
    if (resolvedVariant === 'loss') {
      vignetteRef.current = {
        age: 0,
        life: 0.42,
        peakAlpha: 0.14,
        rgbEdge: '217, 59, 82',
        rgbMid: '166, 34, 56',
        innerStop: 0.44,
        attackRatio: 0.18,
      };
      glintRef.current.age = glintRef.current.life;
    } else if (resolvedVariant === 'big-win') {
      vignetteRef.current = {
        age: 0,
        life: reducedMotion ? 0.85 : 1.05,
        peakAlpha: reducedMotion ? 0.18 : 0.17,
        rgbEdge: '230, 178, 60',
        rgbMid: '247, 227, 181',
        innerStop: 0.42,
        attackRatio: 0.15,
      };
      glintRef.current = {
        age: 0,
        life: reducedMotion ? 0.65 : 0.48,
        x: ox,
        y: oy,
        radius: 155 * sizeScale,
        peakAlpha: reducedMotion ? 0.12 : 0.18,
      };
    } else {
      vignetteRef.current = {
        age: 0,
        life: reducedMotion ? 0.62 : 0.56,
        peakAlpha: reducedMotion ? 0.12 : 0.08,
        rgbEdge: '230, 178, 60',
        rgbMid: '247, 227, 181',
        innerStop: 0.48,
        attackRatio: 0.18,
      };
      glintRef.current = {
        age: 0,
        life: reducedMotion ? 0.52 : 0.34,
        x: ox,
        y: oy,
        radius: 112 * sizeScale,
        peakAlpha: reducedMotion ? 0.1 : 0.14,
      };
    }

    if (reducedMotion) {
      ensureLoopRunning();
      return;
    }

    const variantSeed =
      resolvedVariant === 'big-win' ? 7919 : resolvedVariant === 'loss' ? 3571 : 131;
    const rng = createSeededRng(triggerKey * 37 + variantSeed);

    const spawnCannon = (
      count: number,
      cx: number,
      cy: number,
      angleMin: number,
      angleMax: number,
      speedMin: number,
      speedMax: number,
      lifeMin: number,
      lifeMax: number,
      swatches: readonly ConfettiSwatch[],
    ) => {
      const slots = acquireSlots(pool, count);
      for (let i = 0; i < slots.length; i++) {
        const p = slots[i];
        const shape = pickWinShape(rng());
        const swatch = swatches[Math.floor(rng() * swatches.length)];
        const angle = angleMin + rng() * (angleMax - angleMin);
        const speed = (speedMin + rng() * (speedMax - speedMin)) * trajScale;

        const isFine = shape === 'diamond' || shape === 'star4';

        p.active = true;
        p.x = cx + (rng() - 0.5) * 22 * sizeScale;
        p.y = cy + (rng() - 0.5) * 18 * sizeScale;
        p.vx = Math.cos(angle) * speed * aspectBoost;
        p.vy = Math.sin(angle) * speed;
        p.size = (isFine ? 3.4 + rng() * 2.2 : 5.4 + rng() * 3.1) * sizeScale;
        p.aspect = shape === 'foil' ? 1.42 + rng() * 0.58 : 1;
        p.age = 0;
        p.life = lifeMin + rng() * (lifeMax - lifeMin);
        p.tiltX = rng() * Math.PI * 2;
        p.tiltY = rng() * Math.PI * 2;
        p.spin = rng() * Math.PI * 2;
        p.vTiltX = (rng() > 0.5 ? 1 : -1) * (4.5 + rng() * 6.5);
        p.vTiltY = (rng() > 0.5 ? 1 : -1) * (3.6 + rng() * 5.8);
        p.vSpin = (rng() - 0.5) * 5.2;
        p.flutterPhase = rng() * Math.PI * 2;
        p.flutterFreq = 2.6 + rng() * 2.3;
        p.flutterAmp = (isFine ? 18 + rng() * 22 : 30 + rng() * 40) * trajScale;
        p.quadDrag = ((isFine ? 0.0021 : 0.0028) + rng() * 0.0012) / trajScale;
        p.linearDrag = 0.62 + rng() * 0.36;
        p.gravity = (isFine ? 175 + rng() * 55 : 132 + rng() * 58) * trajScale;
        p.shape = shape;
        p.color = swatch.color;
        p.backColor = swatch.backColor;
        p.highlight = swatch.highlight;
        p.metallic = swatch.metallic;
        p.shapeSeed = rng();
        p.baseAlpha = 0.94;
      }
    };

    const spawnCentralFountain = (
      count: number,
      cx: number,
      cy: number,
      speedMin: number,
      speedMax: number,
      lifeMin: number,
      lifeMax: number,
      swatches: readonly ConfettiSwatch[],
    ) => {
      const slots = acquireSlots(pool, count);
      for (let i = 0; i < slots.length; i++) {
        const p = slots[i];
        const shapeRoll = rng();
        const shape: ParticleShape =
          shapeRoll < 0.36
            ? 'foil'
            : shapeRoll < 0.58
              ? 'ribbon'
              : shapeRoll < 0.8
                ? 'diamond'
                : 'star4';
        const swatch = swatches[Math.floor(rng() * swatches.length)];
        // Mostly buoyant upward champagne fan with a few radiant 360° glints
        const angle =
          shape === 'star4' || rng() < 0.22
            ? rng() * Math.PI * 2
            : -Math.PI * 0.92 + rng() * Math.PI * 0.84;
        const speed = (speedMin + rng() * (speedMax - speedMin)) * trajScale;
        const isFine = shape === 'diamond' || shape === 'star4';

        p.active = true;
        p.x = cx + (rng() - 0.5) * 28 * sizeScale;
        p.y = cy + (rng() - 0.5) * 20 * sizeScale;
        p.vx = Math.cos(angle) * speed * Math.min(1.18, aspectBoost);
        p.vy = Math.sin(angle) * speed - (85 + rng() * 110) * trajScale;
        p.size = (isFine ? 3.5 + rng() * 2.4 : 5.2 + rng() * 2.8) * sizeScale;
        p.aspect = shape === 'foil' ? 1.4 + rng() * 0.55 : 1;
        p.age = 0;
        p.life = lifeMin + rng() * (lifeMax - lifeMin);
        p.tiltX = rng() * Math.PI * 2;
        p.tiltY = rng() * Math.PI * 2;
        p.spin = rng() * Math.PI * 2;
        p.vTiltX = (rng() > 0.5 ? 1 : -1) * (4.8 + rng() * 6.8);
        p.vTiltY = (rng() > 0.5 ? 1 : -1) * (3.8 + rng() * 5.8);
        p.vSpin = (rng() - 0.5) * 5.6;
        p.flutterPhase = rng() * Math.PI * 2;
        p.flutterFreq = 2.5 + rng() * 2.4;
        p.flutterAmp = (isFine ? 16 + rng() * 22 : 28 + rng() * 38) * trajScale;
        p.quadDrag = ((isFine ? 0.0022 : 0.003) + rng() * 0.0012) / trajScale;
        p.linearDrag = 0.65 + rng() * 0.35;
        p.gravity = (isFine ? 170 + rng() * 55 : 138 + rng() * 56) * trajScale;
        p.shape = shape;
        p.color = swatch.color;
        p.backColor = swatch.backColor;
        p.highlight = swatch.highlight;
        p.metallic = swatch.metallic;
        p.shapeSeed = rng();
        p.baseAlpha = 0.95;
      }
    };

    const spawnTopCurtainShower = (count: number, seedOffset: number) => {
      const liveW = sizeRef.current.w || w;
      const liveH = sizeRef.current.h || h;
      const liveTrajScale = Math.max(0.55, Math.min(1.45, liveH / 600));
      const liveSizeScale = Math.max(0.76, Math.min(1.28, Math.min(liveW, liveH) / 480));
      const waveRng = createSeededRng(triggerKey * 97 + seedOffset);
      const slots = acquireSlots(pool, count);

      for (let i = 0; i < slots.length; i++) {
        const p = slots[i];
        const shape = pickWinShape(waveRng());
        const swatch =
          BIG_WIN_SHOWER_SWATCHES[Math.floor(waveRng() * BIG_WIN_SHOWER_SWATCHES.length)];
        const isFine = shape === 'diamond' || shape === 'star4';

        // Evenly stratified across the stage width with organic jitter
        const lane = (i + 0.15 + waveRng() * 0.7) / Math.max(1, slots.length);

        p.active = true;
        p.x = (0.04 + lane * 0.92) * liveW;
        p.y = (-0.04 + waveRng() * 0.09) * liveH;
        p.vx = (waveRng() - 0.5) * 95 * liveTrajScale;
        p.vy = (55 + waveRng() * 135) * liveTrajScale;
        p.size = (isFine ? 3.8 + waveRng() * 2.2 : 5.8 + waveRng() * 3.0) * liveSizeScale;
        p.aspect = shape === 'foil' ? 1.45 + waveRng() * 0.55 : 1;
        p.age = 0;
        p.life = 2.35 + waveRng() * 0.75;
        p.tiltX = waveRng() * Math.PI * 2;
        p.tiltY = waveRng() * Math.PI * 2;
        p.spin = waveRng() * Math.PI * 2;
        p.vTiltX = (waveRng() > 0.5 ? 1 : -1) * (4.0 + waveRng() * 5.6);
        p.vTiltY = (waveRng() > 0.5 ? 1 : -1) * (3.2 + waveRng() * 5.0);
        p.vSpin = (waveRng() - 0.5) * 4.2;
        p.flutterPhase = waveRng() * Math.PI * 2;
        p.flutterFreq = 2.4 + waveRng() * 2.1;
        p.flutterAmp = (isFine ? 22 + waveRng() * 24 : 36 + waveRng() * 42) * liveTrajScale;
        p.quadDrag = (0.0029 + waveRng() * 0.0012) / liveTrajScale;
        p.linearDrag = 0.68 + waveRng() * 0.32;
        p.gravity = (118 + waveRng() * 52) * liveTrajScale;
        p.shape = shape;
        p.color = swatch.color;
        p.backColor = swatch.backColor;
        p.highlight = swatch.highlight;
        p.metallic = swatch.metallic;
        p.shapeSeed = waveRng();
        p.baseAlpha = 0.96;
      }
    };

    const spawnLossCascade = (count: number) => {
      void count;
      // Intentionally quiet on loss: subtle crimson vignette pulse plays without celebratory particles
    };

    if (resolvedVariant === 'win') {
      // Standard Win (~95 pieces): dual flank cannons (0.16, 0.78 & 0.84, 0.78) + central fountain
      spawnCannon(34, w * 0.16, h * 0.78, -1.34, -0.58, 560, 1060, 2.2, 2.8, WIN_SWATCHES);
      spawnCannon(34, w * 0.84, h * 0.78, -2.56, -1.8, 560, 1060, 2.2, 2.8, WIN_SWATCHES);
      spawnCentralFountain(27, ox, oy, 260, 660, 2.15, 2.75, WIN_SWATCHES);
    } else if (resolvedVariant === 'big-win') {
      // Big Win (~185 pieces): Wave 1 twin cannons + grand fountain (130), Wave 2 @240ms top-curtain shower (55)
      spawnCannon(48, w * 0.14, h * 0.82, -1.36, -0.52, 650, 1220, 2.35, 3.05, WIN_SWATCHES);
      spawnCannon(48, w * 0.86, h * 0.82, -2.62, -1.78, 650, 1220, 2.35, 3.05, WIN_SWATCHES);
      spawnCentralFountain(34, ox, oy, 310, 780, 2.3, 2.95, WIN_SWATCHES);

      const wave2Timer = window.setTimeout(() => {
        timersRef.current.delete(wave2Timer);
        spawnTopCurtainShower(55, 11887);
        ensureLoopRunning();
      }, 240);
      timersRef.current.add(wave2Timer);
    } else {
      // Loss: quiet, refined dark-crimson vignette pulse only (no falling confetti particles)
      spawnLossCascade(0);
    }

    ensureLoopRunning();
  }, [triggerKey, big, variant, origin?.x, origin?.y]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={[
        'pointer-events-none absolute inset-0 z-20 overflow-hidden',
        className ?? '',
      ].join(' ')}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}

export default ThreeWinBurst;
