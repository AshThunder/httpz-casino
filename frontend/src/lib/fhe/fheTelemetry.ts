import { useSyncExternalStore } from 'react';
import type { Hex } from 'viem';
import { GAMES_BY_ID, type GameId } from '@/data/games';

export type FhePipelineMode = 'public-kms' | 'private-acl' | 'zero-reveal';
export type FheRunStatus = 'idle' | 'working' | 'sealed' | 'verified' | 'error';
export type FheStepId = 'encrypt' | 'submit' | 'decrypt' | 'verify';
export type FheStepState = 'pending' | 'active' | 'done' | 'error';

export interface FheTelemetryStep {
  id: FheStepId;
  label: string;
  shortLabel: string;
  state: FheStepState;
  detail?: string;
  txHash?: Hex;
  startedAt?: number;
  durationMs?: number;
}

export interface FheTelemetryRun {
  id: string;
  gameId: GameId;
  gameName: string;
  contractName: string;
  mode: FhePipelineMode;
  status: FheRunStatus;
  message: string;
  fheTypes: string[];
  steps: FheTelemetryStep[];
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  latestTxHash?: Hex;
  latestHandle?: Hex;
  proofSignature?: string;
  errorMessage?: string;
}

interface FheTelemetryState {
  byGame: Partial<Record<GameId, FheTelemetryRun>>;
  activeRunGameId: GameId | null;
  lastGameId: GameId | null;
  recentRuns: FheTelemetryRun[];
}

const MAX_RECENT_RUNS = 12;

let state: FheTelemetryState = {
  byGame: {},
  activeRunGameId: null,
  lastGameId: null,
  recentRuns: [],
};

const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): FheTelemetryState {
  return state;
}

function makeRunId(gameId: GameId): string {
  return `fhe-${gameId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function recordRecent(run: FheTelemetryRun, prevRecent: FheTelemetryRun[]): FheTelemetryRun[] {
  const withoutSame = prevRecent.filter((r) => r.id !== run.id);
  return [run, ...withoutSame].slice(0, MAX_RECENT_RUNS);
}

function commitRun(
  gameId: GameId,
  run: FheTelemetryRun,
  options?: { archive?: boolean },
) {
  const nextByGame: Partial<Record<GameId, FheTelemetryRun>> = {
    ...state.byGame,
    [gameId]: run,
  };

  let nextActive = state.activeRunGameId;
  if (run.status === 'working') {
    nextActive = gameId;
  } else if (nextActive === gameId) {
    // Check if any other game is still working
    const otherWorking = Object.values(nextByGame).find(
      (r) => r && r.gameId !== gameId && r.status === 'working',
    );
    nextActive = otherWorking ? otherWorking.gameId : null;
  }

  state = {
    byGame: nextByGame,
    activeRunGameId: nextActive,
    lastGameId: gameId,
    recentRuns: options?.archive ? recordRecent(run, state.recentRuns) : state.recentRuns,
  };
  emitChange();
}

function updateSteps(
  steps: FheTelemetryStep[],
  targetId: FheStepId,
  updater: (step: FheTelemetryStep) => FheTelemetryStep,
): FheTelemetryStep[] {
  return steps.map((step) => (step.id === targetId ? updater(step) : step));
}

function completeActiveBefore(
  steps: FheTelemetryStep[],
  beforeId: FheStepId,
  now: number,
): FheTelemetryStep[] {
  let seenTarget = false;
  return steps.map((step) => {
    if (step.id === beforeId) {
      seenTarget = true;
      return step;
    }
    if (!seenTarget && step.state === 'active') {
      return {
        ...step,
        state: 'done',
        durationMs: step.startedAt ? Math.max(100, now - step.startedAt) : step.durationMs,
      };
    }
    return step;
  });
}

function isRevealFn(functionName: string): boolean {
  return (
    /^reveal/i.test(functionName) ||
    functionName === 'settleMatch' ||
    functionName === 'settleShowdown'
  );
}

function isSingleWriteTerminal(gameId: GameId, functionName: string): 'sealed' | 'verified' | null {
  if (gameId === 'mines' && functionName === 'startGame') return 'sealed';
  if (gameId === 'hilo' && functionName === 'cashout') return 'verified';
  if (gameId === 'liars-dice' && functionName === 'placeBid') return 'sealed';
  if (gameId === 'holdem' && (functionName === 'checkOrCall' || functionName === 'raise')) {
    return 'sealed';
  }
  return null;
}

export const fheTelemetry = {
  getLastGameId(): GameId | null {
    return state.activeRunGameId ?? state.lastGameId;
  },

  setMessage(gameId: GameId, message: string) {
    const existing = state.byGame[gameId];
    if (!existing || existing.message === message) return;
    commitRun(gameId, {
      ...existing,
      message,
      updatedAt: Date.now(),
    });
  },

  startEncrypt(gameId: GameId, fheTypes: readonly string[]) {
    const now = Date.now();
    const game = GAMES_BY_ID[gameId];
    const typeList = [...fheTypes];
    const detail = typeList.length > 0 ? typeList.join(' + ') : game.fheType;

    const existing = state.byGame[gameId];
    const carryMsg =
      existing && now - existing.updatedAt < 4_000 && existing.message
        ? existing.message
        : `Encrypting ${detail} inputs with local ZKPoK...`;

    const run: FheTelemetryRun = {
      id: makeRunId(gameId),
      gameId,
      gameName: game.name,
      contractName: game.contractName,
      mode: 'public-kms',
      status: 'working',
      message: carryMsg,
      fheTypes: typeList,
      startedAt: now,
      updatedAt: now,
      steps: [
        {
          id: 'encrypt',
          label: 'ZKPoK Encrypt',
          shortLabel: 'ZKPoK',
          state: 'active',
          detail,
          startedAt: now,
        },
        {
          id: 'submit',
          label: 'Sepolia FHEVM',
          shortLabel: 'Sepolia',
          state: 'pending',
          detail: game.contractName,
        },
        {
          id: 'decrypt',
          label: 'Zama KMS',
          shortLabel: 'KMS',
          state: 'pending',
          detail: 'Threshold / ACL',
        },
        {
          id: 'verify',
          label: 'On-Chain Proof',
          shortLabel: 'Verify',
          state: 'pending',
          detail: 'FHE.checkSignatures',
        },
      ],
    };

    commitRun(gameId, run);
  },

  finishEncrypt(gameId: GameId, proofBytes: number, handles: readonly Hex[]) {
    const existing = state.byGame[gameId];
    if (!existing) return;
    const now = Date.now();
    const typeStr = existing.fheTypes.join(' + ');
    const detail =
      proofBytes > 0
        ? `${typeStr || 'TFHE'} · ${proofBytes} B ZKPoK`
        : `${typeStr || 'TFHE'} sealed`;

    const nextSteps = updateSteps(existing.steps, 'encrypt', (step) => ({
      ...step,
      state: 'done',
      detail,
      durationMs: step.startedAt ? Math.max(80, now - step.startedAt) : undefined,
    }));

    commitRun(gameId, {
      ...existing,
      steps: nextSteps,
      latestHandle: handles[0] ?? existing.latestHandle,
      updatedAt: now,
    });
  },

  startSubmit(gameId: GameId, functionName: string) {
    const now = Date.now();
    const game = GAMES_BY_ID[gameId];
    const existing = state.byGame[gameId];
    const callSig = `${game.contractName}.${functionName}()`;

    // 1. On-chain proof verification write (`reveal*`) continues current run at Step 4
    if (isRevealFn(functionName) && existing) {
      let nextSteps = completeActiveBefore(existing.steps, 'verify', now);
      if (!nextSteps.some((s) => s.id === 'verify')) {
        nextSteps = [
          ...nextSteps,
          {
            id: 'verify',
            label: 'On-Chain Proof',
            shortLabel: 'Verify',
            state: 'active',
            detail: `${functionName}()`,
            startedAt: now,
          },
        ];
      } else {
        nextSteps = updateSteps(nextSteps, 'verify', (step) => ({
          ...step,
          state: 'active',
          detail: `${functionName}()`,
          startedAt: now,
        }));
      }

      commitRun(gameId, {
        ...existing,
        status: 'working',
        steps: nextSteps,
        finishedAt: undefined,
        errorMessage: undefined,
        updatedAt: now,
      });
      return;
    }

    // 2. Zero-Reveal Fold (`fold`) gets a signature privacy pipeline
    if (functionName === 'fold') {
      const run: FheTelemetryRun = {
        id: makeRunId(gameId),
        gameId,
        gameName: game.name,
        contractName: game.contractName,
        mode: 'zero-reveal',
        status: 'working',
        message: 'Folding on Sepolia (cards stay encrypted forever)...',
        fheTypes: [],
        startedAt: now,
        updatedAt: now,
        steps: [
          {
            id: 'submit',
            label: 'Sepolia FHEVM',
            shortLabel: 'Sepolia',
            state: 'active',
            detail: callSig,
            startedAt: now,
          },
          {
            id: 'verify',
            label: 'Zero KMS Reveal',
            shortLabel: '0-Reveal',
            state: 'pending',
            detail: 'Sealed forever',
          },
        ],
      };
      commitRun(gameId, run);
      return;
    }

    // 3. Continuing a fresh encrypt → submit pipeline
    const canContinueEncrypted =
      existing &&
      existing.status === 'working' &&
      existing.steps.some((s) => s.id === 'encrypt' && s.state === 'done') &&
      existing.steps.some((s) => s.id === 'submit' && s.state === 'pending');

    if (canContinueEncrypted && existing) {
      const nextSteps = updateSteps(existing.steps, 'submit', (step) => ({
        ...step,
        state: 'active',
        detail: `${functionName}()`,
        startedAt: now,
      }));
      commitRun(gameId, {
        ...existing,
        steps: nextSteps,
        updatedAt: now,
      });
      return;
    }

    // 4. Mid-round action with no client encryption (revealTile, hit, stand, cashout, play, etc.)
    const expectsKms =
      functionName === 'stand' ||
      (gameId === 'mines' && functionName === 'cashout') ||
      (gameId === 'three-card-poker' && functionName === 'play') ||
      functionName === 'callLiar';
    const expectsPrivateAcl =
      functionName === 'revealTile' || functionName === 'hit' || functionName === 'guess';

    const steps: FheTelemetryStep[] = [
      {
        id: 'submit',
        label: 'Sepolia FHEVM',
        shortLabel: 'Sepolia',
        state: 'active',
        detail: `${functionName}()`,
        startedAt: now,
      },
    ];

    if (expectsPrivateAcl) {
      steps.push({
        id: 'decrypt',
        label: 'EIP-712 ACL',
        shortLabel: 'ACL',
        state: 'pending',
        detail: 'Private userDecrypt',
      });
    } else if (expectsKms && !(gameId === 'hilo' && functionName === 'cashout')) {
      steps.push(
        {
          id: 'decrypt',
          label: 'Zama KMS',
          shortLabel: 'KMS',
          state: 'pending',
          detail: 'Threshold decryption',
        },
        {
          id: 'verify',
          label: 'On-Chain Proof',
          shortLabel: 'Verify',
          state: 'pending',
          detail: 'FHE.checkSignatures',
        },
      );
    }

    const run: FheTelemetryRun = {
      id: makeRunId(gameId),
      gameId,
      gameName: game.name,
      contractName: game.contractName,
      mode: expectsPrivateAcl ? 'private-acl' : 'public-kms',
      status: 'working',
      message: `Submitting ${functionName}() on Sepolia...`,
      fheTypes: [],
      startedAt: now,
      updatedAt: now,
      steps,
    };
    commitRun(gameId, run);
  },

  attachTxHash(gameId: GameId, functionName: string, txHash: Hex) {
    const existing = state.byGame[gameId];
    if (!existing) return;
    const now = Date.now();
    const targetStep: FheStepId = isRevealFn(functionName) ? 'verify' : 'submit';
    const nextSteps = updateSteps(existing.steps, targetStep, (step) => ({
      ...step,
      txHash,
    }));

    commitRun(gameId, {
      ...existing,
      steps: nextSteps,
      latestTxHash: txHash,
      updatedAt: now,
    });
  },

  finishSubmit(gameId: GameId, functionName: string, txHash: Hex) {
    const existing = state.byGame[gameId];
    if (!existing) return;
    const now = Date.now();

    // 1. Reveal tx completed → run verified!
    if (isRevealFn(functionName)) {
      const nextSteps = updateSteps(existing.steps, 'verify', (step) => ({
        ...step,
        state: 'done',
        txHash,
        durationMs: step.startedAt ? Math.max(100, now - step.startedAt) : undefined,
      }));
      commitRun(
        gameId,
        {
          ...existing,
          status: 'verified',
          message: `${existing.gameName} KMS proof verified on-chain (${functionName})`,
          steps: nextSteps,
          latestTxHash: txHash,
          finishedAt: now,
          updatedAt: now,
        },
        { archive: true },
      );
      return;
    }

    // 2. Zero-Reveal Fold completed
    if (functionName === 'fold') {
      const nextSteps = existing.steps.map((step) => {
        if (step.id === 'submit') {
          return {
            ...step,
            state: 'done' as const,
            txHash,
            durationMs: step.startedAt ? Math.max(100, now - step.startedAt) : undefined,
          };
        }
        return {
          ...step,
          state: 'done' as const,
          detail: '0 KMS · Sealed',
          durationMs: 0,
        };
      });
      commitRun(
        gameId,
        {
          ...existing,
          mode: 'zero-reveal',
          status: 'sealed',
          message: 'Fold confirmed · Cards stay encrypted forever (Zero KMS Reveal)',
          steps: nextSteps,
          latestTxHash: txHash,
          finishedAt: now,
          updatedAt: now,
        },
        { archive: true },
      );
      return;
    }

    // 3. Mark submit done
    let nextSteps = updateSteps(existing.steps, 'submit', (step) => ({
      ...step,
      state: 'done',
      txHash,
      durationMs: step.startedAt ? Math.max(100, now - step.startedAt) : undefined,
    }));

    // 4. Terminal single-write actions (no decrypt step immediately follows)
    const terminal = isSingleWriteTerminal(gameId, functionName);
    if (terminal) {
      nextSteps = nextSteps.filter((s) => s.id === 'encrypt' || s.id === 'submit');
      commitRun(
        gameId,
        {
          ...existing,
          status: terminal,
          steps: nextSteps,
          latestTxHash: txHash,
          finishedAt: now,
          updatedAt: now,
        },
        { archive: true },
      );
      return;
    }

    commitRun(gameId, {
      ...existing,
      steps: nextSteps,
      latestTxHash: txHash,
      updatedAt: now,
    });
  },

  startPrivateDecrypt(gameId: GameId, handles: readonly Hex[]) {
    const now = Date.now();
    const game = GAMES_BY_ID[gameId];
    const existing = state.byGame[gameId];
    const detail =
      handles.length > 1
        ? `EIP-712 userDecrypt (${handles.length} handles)`
        : 'EIP-712 userDecrypt (player only)';

    if (existing && (existing.status === 'working' || now - existing.updatedAt < 8_000)) {
      let nextSteps = completeActiveBefore(existing.steps, 'decrypt', now).filter(
        (s) => s.id !== 'verify',
      );
      if (nextSteps.some((s) => s.id === 'decrypt')) {
        nextSteps = updateSteps(nextSteps, 'decrypt', (step) => ({
          ...step,
          label: 'EIP-712 ACL',
          shortLabel: 'ACL',
          state: 'active',
          detail,
          startedAt: now,
        }));
      } else {
        nextSteps = [
          ...nextSteps,
          {
            id: 'decrypt',
            label: 'EIP-712 ACL',
            shortLabel: 'ACL',
            state: 'active',
            detail,
            startedAt: now,
          },
        ];
      }
      commitRun(gameId, {
        ...existing,
        mode: 'private-acl',
        status: 'working',
        steps: nextSteps,
        latestHandle: handles[0] ?? existing.latestHandle,
        finishedAt: undefined,
        errorMessage: undefined,
        updatedAt: now,
      });
      return;
    }

    commitRun(gameId, {
      id: makeRunId(gameId),
      gameId,
      gameName: game.name,
      contractName: game.contractName,
      mode: 'private-acl',
      status: 'working',
      message: 'Decrypting private handle via EIP-712 ACL...',
      fheTypes: [],
      startedAt: now,
      updatedAt: now,
      latestHandle: handles[0],
      steps: [
        {
          id: 'decrypt',
          label: 'EIP-712 ACL',
          shortLabel: 'ACL',
          state: 'active',
          detail,
          startedAt: now,
        },
      ],
    });
  },

  finishPrivateDecrypt(gameId: GameId) {
    const existing = state.byGame[gameId];
    if (!existing) return;
    const now = Date.now();
    const nextSteps = updateSteps(existing.steps, 'decrypt', (step) => ({
      ...step,
      state: 'done',
      durationMs: step.startedAt ? Math.max(80, now - step.startedAt) : undefined,
    }));

    commitRun(
      gameId,
      {
        ...existing,
        mode: 'private-acl',
        status: 'sealed',
        steps: nextSteps,
        finishedAt: now,
        updatedAt: now,
      },
      { archive: true },
    );
  },

  startPublicDecrypt(gameId: GameId | null, handles: readonly Hex[]) {
    const resolvedGameId = gameId ?? state.activeRunGameId ?? state.lastGameId;
    if (!resolvedGameId) return;
    const now = Date.now();
    const game = GAMES_BY_ID[resolvedGameId];
    const existing = state.byGame[resolvedGameId];
    const detail =
      handles.length > 1
        ? `KMS threshold (${handles.length} handles)`
        : 'KMS threshold decryption';

    if (existing && (existing.status === 'working' || now - existing.updatedAt < 15_000)) {
      let nextSteps = completeActiveBefore(existing.steps, 'decrypt', now);
      if (nextSteps.some((s) => s.id === 'decrypt')) {
        nextSteps = updateSteps(nextSteps, 'decrypt', (step) => ({
          ...step,
          label: 'Zama KMS',
          shortLabel: 'KMS',
          state: 'active',
          detail,
          startedAt: now,
        }));
      } else {
        nextSteps = [
          ...nextSteps,
          {
            id: 'decrypt',
            label: 'Zama KMS',
            shortLabel: 'KMS',
            state: 'active',
            detail,
            startedAt: now,
          },
        ];
      }
      commitRun(resolvedGameId, {
        ...existing,
        mode: 'public-kms',
        status: 'working',
        steps: nextSteps,
        latestHandle: handles[0] ?? existing.latestHandle,
        finishedAt: undefined,
        errorMessage: undefined,
        updatedAt: now,
      });
      return;
    }

    commitRun(resolvedGameId, {
      id: makeRunId(resolvedGameId),
      gameId: resolvedGameId,
      gameName: game.name,
      contractName: game.contractName,
      mode: 'public-kms',
      status: 'working',
      message: 'Polling Zama KMS threshold proof...',
      fheTypes: [],
      startedAt: now,
      updatedAt: now,
      latestHandle: handles[0],
      steps: [
        {
          id: 'decrypt',
          label: 'Zama KMS',
          shortLabel: 'KMS',
          state: 'active',
          detail,
          startedAt: now,
        },
        {
          id: 'verify',
          label: 'On-Chain Proof',
          shortLabel: 'Verify',
          state: 'pending',
          detail: 'FHE.checkSignatures',
        },
      ],
    });
  },

  updatePublicDecryptPoll(gameId: GameId | null, attempt: number, max: number) {
    const resolvedGameId = gameId ?? state.activeRunGameId ?? state.lastGameId;
    if (!resolvedGameId) return;
    const existing = state.byGame[resolvedGameId];
    if (!existing) return;
    const nextSteps = updateSteps(existing.steps, 'decrypt', (step) => ({
      ...step,
      detail: `Threshold poll ${attempt}/${max}`,
    }));
    commitRun(resolvedGameId, {
      ...existing,
      steps: nextSteps,
      updatedAt: Date.now(),
    });
  },

  finishPublicDecrypt(gameId: GameId | null, proofSignature?: string) {
    const resolvedGameId = gameId ?? state.activeRunGameId ?? state.lastGameId;
    if (!resolvedGameId) return;
    const existing = state.byGame[resolvedGameId];
    if (!existing) return;
    const now = Date.now();
    const nextSteps = updateSteps(existing.steps, 'decrypt', (step) => ({
      ...step,
      state: 'done',
      detail: 'KMS signature received',
      durationMs: step.startedAt ? Math.max(80, now - step.startedAt) : undefined,
    }));

    commitRun(resolvedGameId, {
      ...existing,
      steps: nextSteps,
      proofSignature: proofSignature ?? existing.proofSignature,
      updatedAt: now,
    });
  },

  /** Used for standalone KMS reads that do not invoke a follow-up `reveal*` tx (e.g. Hold'em Flop/Turn/River). */
  finishStandaloneDecrypt(gameId: GameId, summaryMessage?: string) {
    const existing = state.byGame[gameId];
    if (!existing || existing.status !== 'working') return;
    const now = Date.now();
    const nextSteps = existing.steps
      .filter((s) => !(s.id === 'verify' && s.state === 'pending'))
      .map((s) =>
        s.state === 'active'
          ? {
              ...s,
              state: 'done' as const,
              durationMs: s.startedAt ? Math.max(80, now - s.startedAt) : undefined,
            }
          : s,
      );

    commitRun(
      gameId,
      {
        ...existing,
        status: 'sealed',
        message: summaryMessage ?? existing.message,
        steps: nextSteps,
        finishedAt: now,
        updatedAt: now,
      },
      { archive: true },
    );
  },

  failRun(gameId: GameId | null, errorMessage: string) {
    const resolvedGameId = gameId ?? state.activeRunGameId ?? state.lastGameId;
    if (!resolvedGameId) return;
    const existing = state.byGame[resolvedGameId];
    if (!existing) return;
    const now = Date.now();
    const nextSteps = existing.steps.map((step) =>
      step.state === 'active'
        ? {
            ...step,
            state: 'error' as const,
            durationMs: step.startedAt ? Math.max(50, now - step.startedAt) : undefined,
          }
        : step,
    );

    commitRun(
      resolvedGameId,
      {
        ...existing,
        status: 'error',
        errorMessage,
        message: errorMessage,
        steps: nextSteps,
        finishedAt: now,
        updatedAt: now,
      },
      { archive: true },
    );
  },
};

export function useGameFheTelemetry(gameId: GameId): FheTelemetryRun | null {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return snap.byGame[gameId] ?? null;
}

export function useActiveFheRun(): FheTelemetryRun | null {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return snap.activeRunGameId ? snap.byGame[snap.activeRunGameId] ?? null : null;
}

export function useRecentFheRuns(): readonly FheTelemetryRun[] {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return snap.recentRuns;
}

export function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0.0s';
  if (ms < 1000) return `${Math.max(0.1, ms / 1000).toFixed(1)}s`;
  return `${(ms / 1000).toFixed(1)}s`;
}
