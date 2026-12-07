export type SoundEffect =
  | 'click'
  | 'chip'
  | 'deal'
  | 'win'
  | 'bigWin'
  | 'loss'
  | 'reveal'
  | 'toggle'
  | 'cipher'
  | 'dice'
  | 'slotStop';

type AudioGroup = 'ui' | 'sfx';

type SfxAssetKey =
  | 'click'
  | 'chip'
  | 'deal'
  | 'cipher'
  | 'reveal'
  | 'win'
  | 'big-win'
  | 'loss'
  | 'dice'
  | 'slot-stop'
  | 'lounge-ambience';

interface EffectConfig {
  asset: Exclude<SfxAssetKey, 'lounge-ambience'>;
  group: AudioGroup;
  gain: number;
  playbackRate?: number;
  pitchJitter?: number;
  startOffset?: number;
  cooldownMs: number;
  duckAmbience?: boolean;
}

const SFX_PRELOAD_KEYS: ReadonlyArray<Exclude<SfxAssetKey, 'lounge-ambience'>> = [
  'click',
  'chip',
  'deal',
  'cipher',
  'reveal',
  'win',
  'big-win',
  'loss',
  'dice',
  'slot-stop',
];

const ASSET_FILES: Record<SfxAssetKey, string> = {
  click: 'click.mp3',
  chip: 'chip.mp3',
  deal: 'deal.mp3',
  cipher: 'cipher.mp3',
  reveal: 'reveal.mp3',
  win: 'win.mp3',
  'big-win': 'big-win.mp3',
  loss: 'loss.mp3',
  dice: 'dice.mp3',
  'slot-stop': 'slot-stop.mp3',
  'lounge-ambience': 'lounge-ambience.mp3',
};

const EFFECT_CONFIG: Record<SoundEffect, EffectConfig> = {
  click: {
    asset: 'click',
    group: 'ui',
    gain: 0.36,
    pitchJitter: 0.025,
    cooldownMs: 28,
  },
  toggle: {
    asset: 'click',
    group: 'ui',
    gain: 0.3,
    playbackRate: 1.16,
    pitchJitter: 0.02,
    cooldownMs: 35,
  },
  chip: {
    asset: 'chip',
    group: 'sfx',
    gain: 0.54,
    startOffset: 0.055,
    pitchJitter: 0.035,
    cooldownMs: 35,
  },
  deal: {
    asset: 'deal',
    group: 'sfx',
    gain: 0.95,
    startOffset: 0.06,
    pitchJitter: 0.04,
    cooldownMs: 40,
  },
  cipher: {
    asset: 'cipher',
    group: 'sfx',
    gain: 1.15,
    pitchJitter: 0.015,
    cooldownMs: 70,
  },
  reveal: {
    asset: 'reveal',
    group: 'sfx',
    gain: 1.15,
    pitchJitter: 0.015,
    cooldownMs: 70,
  },
  win: {
    asset: 'win',
    group: 'sfx',
    gain: 0.58,
    pitchJitter: 0.01,
    cooldownMs: 120,
  },
  bigWin: {
    asset: 'big-win',
    group: 'sfx',
    gain: 0.95,
    cooldownMs: 220,
    duckAmbience: true,
  },
  loss: {
    asset: 'loss',
    group: 'sfx',
    gain: 0.42,
    pitchJitter: 0.02,
    cooldownMs: 90,
  },
  dice: {
    asset: 'dice',
    group: 'sfx',
    gain: 0.5,
    startOffset: 0.06,
    pitchJitter: 0.045,
    cooldownMs: 60,
  },
  slotStop: {
    asset: 'slot-stop',
    group: 'sfx',
    gain: 0.52,
    startOffset: 0.055,
    pitchJitter: 0.03,
    cooldownMs: 40,
  },
};

const AMBIENCE_TARGET_GAIN = 0.14;
const AMBIENCE_MAKEUP_GAIN = 2.1;
const AMBIENCE_FADE_IN_SEC = 0.9;
const AMBIENCE_FADE_OUT_SEC = 0.55;
const AMBIENCE_LOOP_TRIM_SEC = 0.03;

let sharedCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let uiGain: GainNode | null = null;
let sfxGain: GainNode | null = null;
let ambienceMakeupGain: GainNode | null = null;
let ambienceGain: GainNode | null = null;
let ambienceDuckGain: GainNode | null = null;
let userSfxVolume = 0.85;

const clampVol = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.85));

export function getSfxVolume(): number {
  return userSfxVolume;
}

export function setSfxVolume(volume: number): void {
  userSfxVolume = clampVol(volume);
  if (sharedCtx && uiGain && sfxGain) {
    try {
      const now = sharedCtx.currentTime;
      uiGain.gain.setTargetAtTime(0.88 * userSfxVolume, now, 0.015);
      sfxGain.gain.setTargetAtTime(0.96 * userSfxVolume, now, 0.015);
    } catch {
      // Ignore gain scheduling errors
    }
  }
}

const decodedBuffers = new Map<SfxAssetKey, AudioBuffer>();
const inflightLoads = new Map<SfxAssetKey, Promise<AudioBuffer | null>>();
const lastPlayedAt = new Map<SoundEffect, number>();

let sfxPreloadTriggered = false;
let gestureUnlockBound = false;
let visibilityListenerBound = false;

let ambienceEnabled = false;
let ambienceSource: AudioBufferSourceNode | null = null;
let ambienceSessionToken = 0;
let ambienceStopTimer: ReturnType<typeof setTimeout> | null = null;

function resolveSfxUrl(asset: SfxAssetKey): string {
  const base = import.meta.env?.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}sfx/${ASSET_FILES[asset]}`;
}

function ensureAudioGraph(ctx: AudioContext): void {
  if (masterGain) return;

  masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(1.0, ctx.currentTime);
  masterGain.connect(ctx.destination);

  uiGain = ctx.createGain();
  uiGain.gain.setValueAtTime(0.88 * userSfxVolume, ctx.currentTime);
  uiGain.connect(masterGain);

  sfxGain = ctx.createGain();
  sfxGain.gain.setValueAtTime(0.96 * userSfxVolume, ctx.currentTime);
  sfxGain.connect(masterGain);

  ambienceDuckGain = ctx.createGain();
  ambienceDuckGain.gain.setValueAtTime(1.0, ctx.currentTime);
  ambienceDuckGain.connect(masterGain);

  ambienceGain = ctx.createGain();
  ambienceGain.gain.setValueAtTime(0.0001, ctx.currentTime);
  ambienceGain.connect(ambienceDuckGain);

  ambienceMakeupGain = ctx.createGain();
  ambienceMakeupGain.gain.setValueAtTime(AMBIENCE_MAKEUP_GAIN, ctx.currentTime);
  ambienceMakeupGain.connect(ambienceGain);
}

function bindVisibilityLifecycle(): void {
  if (visibilityListenerBound || typeof document === 'undefined') return;
  visibilityListenerBound = true;

  document.addEventListener('visibilitychange', () => {
    if (!sharedCtx) return;
    if (document.hidden) {
      if (sharedCtx.state === 'running') {
        void sharedCtx.suspend().catch(() => {});
      }
    } else if (ambienceEnabled && sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }
  });
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;

  if (sharedCtx) {
    ensureAudioGraph(sharedCtx);
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  try {
    sharedCtx = new AudioCtx();
    ensureAudioGraph(sharedCtx);
    bindVisibilityLifecycle();
    return sharedCtx;
  } catch {
    return null;
  }
}

function decodeBufferSafe(ctx: AudioContext, raw: ArrayBuffer): Promise<AudioBuffer> {
  const copy = raw.slice(0);
  return new Promise<AudioBuffer>((resolve, reject) => {
    try {
      const maybePromise = ctx.decodeAudioData(
        copy,
        (decoded) => resolve(decoded),
        (err) => reject(err ?? new Error('Audio decode failed')),
      );
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

function loadAssetBuffer(ctx: AudioContext, asset: SfxAssetKey): Promise<AudioBuffer | null> {
  const cached = decodedBuffers.get(asset);
  if (cached) return Promise.resolve(cached);

  const pending = inflightLoads.get(asset);
  if (pending) return pending;

  if (typeof fetch !== 'function') return Promise.resolve(null);

  const promise = fetch(resolveSfxUrl(asset))
    .then((response) => {
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} loading ${asset}`);
      }
      return response.arrayBuffer();
    })
    .then((arrayBuffer) => decodeBufferSafe(ctx, arrayBuffer))
    .then((audioBuffer) => {
      decodedBuffers.set(asset, audioBuffer);
      return audioBuffer;
    })
    .catch(() => null)
    .finally(() => {
      inflightLoads.delete(asset);
    });

  inflightLoads.set(asset, promise);
  return promise;
}

function triggerLazySfxPreload(ctx: AudioContext): void {
  if (sfxPreloadTriggered) return;
  sfxPreloadTriggered = true;

  for (const key of SFX_PRELOAD_KEYS) {
    void loadAssetBuffer(ctx, key);
  }
}

function bindFirstGestureUnlock(): void {
  if (gestureUnlockBound || typeof window === 'undefined') return;
  gestureUnlockBound = true;

  const onFirstGesture = () => {
    window.removeEventListener('pointerdown', onFirstGesture, true);
    window.removeEventListener('keydown', onFirstGesture, true);

    const ctx = getAudioContext();
    if (ctx) {
      triggerLazySfxPreload(ctx);
    }
  };

  window.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });
}

bindFirstGestureUnlock();

function duckAmbienceForBigWin(ctx: AudioContext): void {
  if (!ambienceEnabled || !ambienceDuckGain) return;
  const now = ctx.currentTime;
  const param = ambienceDuckGain.gain;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(0.52, now + 0.12);
  param.linearRampToValueAtTime(1.0, now + 1.95);
}

function playDecodedBuffer(
  ctx: AudioContext,
  buffer: AudioBuffer,
  config: EffectConfig,
): void {
  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const baseRate = config.playbackRate ?? 1.0;
  const jitter = config.pitchJitter ?? 0;
  const rate =
    jitter > 0 ? baseRate * (1 + (Math.random() * 2 - 1) * jitter) : baseRate;
  source.playbackRate.setValueAtTime(rate, ctx.currentTime);

  const voiceGain = ctx.createGain();
  voiceGain.gain.setValueAtTime(config.gain, ctx.currentTime);

  const bus = (config.group === 'ui' ? uiGain : sfxGain) ?? masterGain ?? ctx.destination;
  source.connect(voiceGain);
  voiceGain.connect(bus);

  source.onended = () => {
    try {
      source.disconnect();
      voiceGain.disconnect();
    } catch {
      // Ignore cleanup errors on already-disconnected nodes
    }
  };

  const rawOffset = config.startOffset ?? 0;
  const safeOffset =
    rawOffset > 0 && buffer.duration > rawOffset + 0.04 ? rawOffset : 0;

  if (config.duckAmbience) {
    duckAmbienceForBigWin(ctx);
  }

  source.start(0, safeOffset);
}

function scheduleTone(
  ctx: AudioContext,
  opts: {
    freq: number;
    endFreq?: number;
    type?: OscillatorType;
    startOffset?: number;
    duration: number;
    gain: number;
    group?: AudioGroup;
  },
): void {
  const now = ctx.currentTime + (opts.startOffset ?? 0);
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();

  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.freq, now);
  if (opts.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), now + opts.duration);
  }

  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.linearRampToValueAtTime(opts.gain, now + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  const bus = (opts.group === 'ui' ? uiGain : sfxGain) ?? masterGain ?? ctx.destination;
  osc.connect(amp);
  amp.connect(bus);

  osc.start(now);
  osc.stop(now + opts.duration + 0.015);
}

function scheduleNoiseBurst(
  ctx: AudioContext,
  opts: {
    duration: number;
    filterFreq: number;
    q?: number;
    gain: number;
    startOffset?: number;
  },
): void {
  const now = ctx.currentTime + (opts.startOffset ?? 0);
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * opts.duration));
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i += 1) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.35));
  }

  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(opts.filterFreq, now);
  filter.Q.setValueAtTime(opts.q ?? 2.4, now);

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(opts.gain, now);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  const bus = sfxGain ?? masterGain ?? ctx.destination;
  source.connect(filter);
  filter.connect(amp);
  amp.connect(bus);

  source.start(now);
}

function playSynthFallback(ctx: AudioContext, effect: SoundEffect): void {
  switch (effect) {
    case 'click':
      scheduleTone(ctx, {
        freq: 620,
        endFreq: 420,
        type: 'triangle',
        duration: 0.035,
        gain: 0.035,
        group: 'ui',
      });
      break;

    case 'toggle':
      scheduleTone(ctx, {
        freq: 520,
        endFreq: 740,
        type: 'sine',
        duration: 0.045,
        gain: 0.032,
        group: 'ui',
      });
      break;

    case 'chip':
      scheduleTone(ctx, { freq: 2150, endFreq: 1780, type: 'triangle', duration: 0.04, gain: 0.04 });
      scheduleTone(ctx, {
        freq: 3420,
        endFreq: 2950,
        type: 'sine',
        startOffset: 0.012,
        duration: 0.045,
        gain: 0.025,
      });
      break;

    case 'deal':
      scheduleNoiseBurst(ctx, { duration: 0.055, filterFreq: 1850, q: 1.8, gain: 0.045 });
      break;

    case 'cipher':
      scheduleTone(ctx, { freq: 784, type: 'sine', duration: 0.06, gain: 0.03 });
      scheduleTone(ctx, {
        freq: 1174.66,
        type: 'sine',
        startOffset: 0.05,
        duration: 0.09,
        gain: 0.028,
      });
      break;

    case 'reveal':
      scheduleTone(ctx, { freq: 587.33, type: 'sine', duration: 0.12, gain: 0.038 });
      scheduleTone(ctx, {
        freq: 880,
        type: 'sine',
        startOffset: 0.06,
        duration: 0.16,
        gain: 0.04,
      });
      break;

    case 'win':
      scheduleTone(ctx, { freq: 523.25, type: 'triangle', duration: 0.14, gain: 0.042 });
      scheduleTone(ctx, {
        freq: 659.25,
        type: 'triangle',
        startOffset: 0.075,
        duration: 0.16,
        gain: 0.042,
      });
      scheduleTone(ctx, {
        freq: 783.99,
        type: 'sine',
        startOffset: 0.15,
        duration: 0.24,
        gain: 0.048,
      });
      break;

    case 'bigWin': {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((freq, idx) => {
        scheduleTone(ctx, {
          freq,
          type: idx < 3 ? 'triangle' : 'sine',
          startOffset: idx * 0.07,
          duration: 0.28,
          gain: 0.046,
        });
      });
      break;
    }

    case 'loss':
      scheduleTone(ctx, { freq: 210, endFreq: 122, type: 'triangle', duration: 0.16, gain: 0.045 });
      break;

    case 'dice':
      scheduleNoiseBurst(ctx, { duration: 0.045, filterFreq: 2400, q: 2.2, gain: 0.038 });
      scheduleNoiseBurst(ctx, {
        duration: 0.04,
        filterFreq: 1950,
        q: 2.5,
        gain: 0.032,
        startOffset: 0.06,
      });
      scheduleTone(ctx, {
        freq: 1480,
        endFreq: 960,
        type: 'triangle',
        startOffset: 0.11,
        duration: 0.04,
        gain: 0.028,
      });
      break;

    case 'slotStop':
      scheduleTone(ctx, { freq: 340, endFreq: 115, type: 'triangle', duration: 0.065, gain: 0.05 });
      scheduleNoiseBurst(ctx, { duration: 0.025, filterFreq: 1400, q: 3.0, gain: 0.03 });
      break;
  }
}

export function playSound(effect: SoundEffect, enabled = true): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const config = EFFECT_CONFIG[effect];
  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const prevMs = lastPlayedAt.get(effect) ?? -Infinity;
  if (nowMs - prevMs < config.cooldownMs) return;
  lastPlayedAt.set(effect, nowMs);

  triggerLazySfxPreload(ctx);

  try {
    const buffer = decodedBuffers.get(config.asset);
    if (buffer) {
      playDecodedBuffer(ctx, buffer, config);
    } else {
      void loadAssetBuffer(ctx, config.asset);
      playSynthFallback(ctx, effect);
    }
  } catch {
    // Ignore audio errors if blocked by browser autoplay policies
  }
}

function stopAmbienceSourceImmediate(): void {
  if (!ambienceSource) return;
  const source = ambienceSource;
  ambienceSource = null;
  try {
    source.stop();
  } catch {
    // Source may already be stopped
  }
  try {
    source.disconnect();
  } catch {
    // Ignore already-disconnected source
  }
}

function clearAmbienceStopTimer(): void {
  if (ambienceStopTimer !== null) {
    clearTimeout(ambienceStopTimer);
    ambienceStopTimer = null;
  }
}

export function isAmbienceEnabled(): boolean {
  return ambienceEnabled;
}

export function setAmbienceEnabled(enabled: boolean): void {
  const next = Boolean(enabled);
  const wasEnabled = ambienceEnabled;

  if (next && wasEnabled && !ambienceSource && inflightLoads.has('lounge-ambience')) {
    return;
  }

  ambienceEnabled = next;
  const token = ++ambienceSessionToken;

  clearAmbienceStopTimer();

  if (!next) {
    if (!sharedCtx || !ambienceGain || !ambienceSource) return;
    try {
      const now = sharedCtx.currentTime;
      const gainParam = ambienceGain.gain;
      gainParam.cancelScheduledValues(now);
      gainParam.setValueAtTime(gainParam.value, now);
      gainParam.linearRampToValueAtTime(0.0001, now + AMBIENCE_FADE_OUT_SEC);

      ambienceStopTimer = setTimeout(() => {
        ambienceStopTimer = null;
        if (!ambienceEnabled) {
          stopAmbienceSourceImmediate();
        }
      }, Math.ceil((AMBIENCE_FADE_OUT_SEC + 0.08) * 1000));
    } catch {
      stopAmbienceSourceImmediate();
    }
    return;
  }

  const ctx = getAudioContext();
  if (!ctx || !ambienceGain || !ambienceMakeupGain) return;

  // If already playing (for example toggled back on during fade-out), crossfade smoothly back in
  if (ambienceSource) {
    try {
      const now = ctx.currentTime;
      const gainParam = ambienceGain.gain;
      gainParam.cancelScheduledValues(now);
      gainParam.setValueAtTime(gainParam.value, now);
      gainParam.linearRampToValueAtTime(AMBIENCE_TARGET_GAIN, now + AMBIENCE_FADE_IN_SEC);
    } catch {
      // Ignore gain scheduling errors
    }
    return;
  }

  void loadAssetBuffer(ctx, 'lounge-ambience').then(async (buffer) => {
    if (!buffer || !ambienceEnabled || token !== ambienceSessionToken) return;
    if (!sharedCtx || !ambienceGain || !ambienceMakeupGain) return;

    try {
      if (sharedCtx.state === 'suspended') {
        await sharedCtx.resume().catch(() => {});
      }
      if (!ambienceEnabled || token !== ambienceSessionToken) return;

      stopAmbienceSourceImmediate();

      const source = sharedCtx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const trim =
        buffer.duration > AMBIENCE_LOOP_TRIM_SEC * 4 ? AMBIENCE_LOOP_TRIM_SEC : 0;
      if (trim > 0) {
        source.loopStart = trim;
        source.loopEnd = buffer.duration - trim;
      }

      source.connect(ambienceMakeupGain);
      ambienceSource = source;

      const now = sharedCtx.currentTime;
      const gainParam = ambienceGain.gain;
      gainParam.cancelScheduledValues(now);
      gainParam.setValueAtTime(0.0001, now);
      gainParam.linearRampToValueAtTime(AMBIENCE_TARGET_GAIN, now + AMBIENCE_FADE_IN_SEC);

      source.start(0, trim);
    } catch {
      stopAmbienceSourceImmediate();
    }
  });
}
