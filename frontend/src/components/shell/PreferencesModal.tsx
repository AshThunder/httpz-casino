import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  Eye,
  Keyboard,
  Music2,
  ShieldAlert,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { isAmbienceEnabled, playSound, setAmbienceEnabled } from '@/lib/audio';
import { useCasino } from '@/store/casinoStore';

const LOSS_LIMIT_OPTIONS: readonly { label: string; value: number | null }[] = [
  { label: 'Off', value: null },
  { label: '100', value: 100 },
  { label: '250', value: 250 },
  { label: '500', value: 500 },
  { label: '1,000', value: 1000 },
];

interface ToggleRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  icon?: ReactNode;
}

function ToggleRow({ id, label, description, checked, onToggle, icon }: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <div className="flex items-start gap-3 min-w-0">
        {icon && (
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1F2533] border border-white/[0.08] text-[#9BA3B4]">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <label
            htmlFor={id}
            className="block text-[14px] font-semibold text-[#F4F5F7] cursor-pointer"
          >
            {label}
          </label>
          <p className="mt-0.5 text-[13px] leading-snug text-[#9BA3B4]">{description}</p>
        </div>
      </div>

      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={onToggle}
        className="inline-flex min-h-[40px] min-w-[48px] shrink-0 items-center justify-end cursor-pointer focus-visible:outline-none group"
      >
        <span
          className={[
            'relative inline-flex h-6 w-11 items-center rounded-full border transition-colors',
            'group-focus-visible:ring-2 group-focus-visible:ring-[#E6B23C]/70 group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-[#171C26]',
            checked
              ? 'bg-[#E6B23C] border-[#E6B23C]'
              : 'bg-[#1F2533] border-white/[0.14]',
          ].join(' ')}
        >
          <span
            className={[
              'inline-block h-4.5 w-4.5 rounded-full transition-transform duration-150',
              checked
                ? 'translate-x-[22px] bg-[#0E1117]'
                : 'translate-x-[2px] bg-[#F4F5F7]',
            ].join(' ')}
          />
        </span>
      </button>
    </div>
  );
}

export function PreferencesModal() {
  const {
    preferencesOpen,
    closePreferences,
    soundOn,
    toggleSound,
    sfxVolume,
    setSfxVolume,
    balanceHidden,
    toggleBalanceHidden,
    hideBalanceOnLoad,
    setHideBalanceOnLoad,
    reducedMotionPref,
    setReducedMotionPref,
    hotkeysEnabled,
    setHotkeysEnabled,
    lossLimit,
    setLossLimit,
    sessionNetPnl,
    lossLimitExceeded,
    openPage,
    playSfx,
    formatCUSDT,
  } = useCasino();

  const [ambienceOn, setAmbienceOn] = useState<boolean>(() => isAmbienceEnabled());
  const [testedFlash, setTestedFlash] = useState<boolean>(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const testTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!preferencesOpen) return;
    setAmbienceOn(isAmbienceEnabled());
    setTestedFlash(false);
    const rafId = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [preferencesOpen]);

  useEffect(() => {
    if (!preferencesOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePreferences();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [preferencesOpen, closePreferences]);

  useEffect(() => {
    return () => {
      if (testTimerRef.current !== null) {
        window.clearTimeout(testTimerRef.current);
      }
    };
  }, []);

  if (!preferencesOpen) return null;

  const volumePercent = Math.round(sfxVolume * 100);

  const handleAmbienceToggle = () => {
    const next = !ambienceOn;
    setAmbienceEnabled(next);
    setAmbienceOn(next);
    playSfx('toggle');
  };

  const handleTestClick = () => {
    playSound('click', true);
    setTestedFlash(true);
    if (testTimerRef.current !== null) {
      window.clearTimeout(testTimerRef.current);
    }
    testTimerRef.current = window.setTimeout(() => {
      setTestedFlash(false);
      testTimerRef.current = null;
    }, 650);
  };

  const handleOpenTerms = () => {
    closePreferences();
    openPage('terms');
  };

  const currentLoss = sessionNetPnl < 0 ? Math.abs(sessionNetPnl) : 0;
  const limitProgressPct =
    lossLimit !== null && lossLimit > 0
      ? Math.min(100, Math.round((currentLoss / lossLimit) * 100))
      : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="preferences-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4 animate-backdrop-in"
      onClick={closePreferences}
    >
      <div
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[#12161E] border border-white/[0.1] shadow-[0_24px_64px_rgba(0,0,0,0.72)] animate-modal-in flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile sheet drag indicator */}
        <div className="flex justify-center pt-2.5 sm:hidden" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-white/[0.16]" />
        </div>

        {/* Sticky Modal Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#12161E]/95 backdrop-blur-sm px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#171C26] border border-white/[0.08] text-[#E6B23C]">
              <SlidersHorizontal strokeWidth={1.8} className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="preferences-modal-title"
                className="font-display text-[18px] font-bold leading-tight text-[#F4F5F7]"
              >
                Preferences
              </h2>
              <p className="truncate text-[13px] text-[#9BA3B4]">
                Audio, privacy, session limits, and hotkeys
              </p>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={closePreferences}
            aria-label="Close preferences"
            className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors cursor-pointer"
          >
            <X strokeWidth={1.85} className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 space-y-6">
          {/* Section 1: Audio & Ambience */}
          <section aria-labelledby="prefs-audio-heading" className="space-y-2.5">
            <h3
              id="prefs-audio-heading"
              className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.1em] text-[#E6B23C]"
            >
              <Volume2 strokeWidth={1.85} className="h-3.5 w-3.5" />
              <span>Audio &amp; Ambience</span>
            </h3>

            <div className="overflow-hidden rounded-xl bg-[#171C26] border border-white/[0.08] divide-y divide-white/[0.06]">
              <ToggleRow
                id="pref-master-sfx"
                label="Master SFX"
                description="Card deals, chips, dice rolls, cipher proofs, and win chimes."
                checked={soundOn}
                onToggle={toggleSound}
                icon={
                  soundOn ? (
                    <Volume2 strokeWidth={1.75} className="h-4 w-4 text-[#E6B23C]" />
                  ) : (
                    <VolumeX strokeWidth={1.75} className="h-4 w-4 text-[#9BA3B4]" />
                  )
                }
              />

              {/* SFX Volume Range Slider + Test Button */}
              <div className="px-4 py-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="pref-sfx-volume"
                    className="text-[14px] font-semibold text-[#F4F5F7]"
                  >
                    SFX Volume
                  </label>
                  <div className="flex items-center gap-2">
                    {!soundOn && (
                      <span className="text-[12px] font-mono text-[#9BA3B4]">Muted</span>
                    )}
                    <span className="min-w-[42px] text-right font-mono-num text-[13px] font-semibold text-[#E6B23C]">
                      {volumePercent}%
                    </span>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="flex-1 space-y-1.5">
                    <div className="flex items-center min-h-[40px]">
                      <input
                        id="pref-sfx-volume"
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={volumePercent}
                        aria-label="SFX volume percentage"
                        onChange={(e) => setSfxVolume(Number(e.target.value) / 100)}
                        style={{
                          background: `linear-gradient(to right, #E6B23C 0%, #E6B23C ${volumePercent}%, #1F2533 ${volumePercent}%, #1F2533 100%)`,
                        }}
                        className={[
                          'h-2 w-full appearance-none rounded-full cursor-pointer accent-[#E6B23C]',
                          '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#E6B23C] [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-[#0E1117] [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-110',
                          '[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#E6B23C] [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-[#0E1117] [&::-moz-range-thumb]:cursor-pointer',
                          !soundOn ? 'opacity-60' : '',
                        ].join(' ')}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono-num text-[11.5px] text-[#9BA3B4]">
                      <span>0%</span>
                      <span>50%</span>
                      <span>100%</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleTestClick}
                    aria-label="Play test click sound"
                    className={[
                      'inline-flex min-h-[40px] min-w-[70px] shrink-0 items-center justify-center rounded-lg border px-3 text-[13px] font-semibold transition-colors cursor-pointer active:scale-[0.98]',
                      testedFlash
                        ? 'bg-[#E6B23C] border-[#E6B23C] text-[#0E1117]'
                        : 'bg-[#1F2533] hover:bg-[#272F40] border-white/[0.1] text-[#F4F5F7]',
                    ].join(' ')}
                  >
                    {testedFlash ? 'Played' : 'Test'}
                  </button>
                </div>
              </div>

              <ToggleRow
                id="pref-lounge-ambience"
                label="Lounge Ambience"
                description="Subtle looping Monte Carlo salon bed that ducks during big wins."
                checked={ambienceOn}
                onToggle={handleAmbienceToggle}
                icon={
                  <Music2
                    strokeWidth={1.75}
                    className={ambienceOn ? 'h-4 w-4 text-[#E6B23C]' : 'h-4 w-4 text-[#9BA3B4]'}
                  />
                }
              />
            </div>
          </section>

          {/* Section 2: Privacy & Display */}
          <section aria-labelledby="prefs-privacy-heading" className="space-y-2.5">
            <h3
              id="prefs-privacy-heading"
              className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.1em] text-[#E6B23C]"
            >
              <Eye strokeWidth={1.85} className="h-3.5 w-3.5" />
              <span>Privacy &amp; Display</span>
            </h3>

            <div className="overflow-hidden rounded-xl bg-[#171C26] border border-white/[0.08] divide-y divide-white/[0.06]">
              <ToggleRow
                id="pref-hide-balance"
                label="Hide Current Balance"
                description="Mask cUSDT balances and personal receipt amounts across the interface."
                checked={balanceHidden}
                onToggle={toggleBalanceHidden}
              />

              <ToggleRow
                id="pref-hide-balance-load"
                label="Auto-Hide Balance on Launch"
                description="Start every new browser session with balance figures masked."
                checked={hideBalanceOnLoad}
                onToggle={() => {
                  setHideBalanceOnLoad(!hideBalanceOnLoad);
                  playSfx('toggle');
                }}
              />

              <ToggleRow
                id="pref-reduced-motion"
                label="Reduced Motion"
                description="Minimize panel transitions and disable smooth auto-scrolling."
                checked={reducedMotionPref}
                onToggle={() => {
                  setReducedMotionPref(!reducedMotionPref);
                  playSfx('toggle');
                }}
              />
            </div>
          </section>

          {/* Section 3: Responsible Play */}
          <section aria-labelledby="prefs-responsible-heading" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3
                id="prefs-responsible-heading"
                className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.1em] text-[#E6B23C]"
              >
                <ShieldAlert strokeWidth={1.85} className="h-3.5 w-3.5" />
                <span>Responsible Play</span>
              </h3>

              <button
                type="button"
                onClick={handleOpenTerms}
                className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#9BA3B4] hover:text-[#E6B23C] transition-colors cursor-pointer"
              >
                <span>Terms &amp; Policy</span>
                <ArrowUpRight strokeWidth={1.8} className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 space-y-3.5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold text-[#F4F5F7]">
                    Session Loss Limit (cUSDT)
                  </span>
                  <span className="font-mono-num text-[12.5px] font-semibold text-[#9BA3B4]">
                    {lossLimit === null
                      ? 'Disabled'
                      : `${lossLimit.toLocaleString('en-US')} cUSDT`}
                  </span>
                </div>
                <p className="mt-0.5 text-[13px] text-[#9BA3B4]">
                  Trigger a reminder alert when your net session loss reaches this threshold.
                </p>
              </div>

              <div
                role="radiogroup"
                aria-label="Session loss limit presets"
                className="grid grid-cols-3 sm:grid-cols-5 gap-2"
              >
                {LOSS_LIMIT_OPTIONS.map((opt) => {
                  const selected = lossLimit === opt.value;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setLossLimit(opt.value);
                        playSfx('toggle');
                      }}
                      className={[
                        'inline-flex min-h-[40px] items-center justify-center rounded-lg border px-2 font-mono-num text-[13px] font-semibold transition-colors cursor-pointer active:scale-[0.98]',
                        selected
                          ? 'bg-[#E6B23C] border-[#E6B23C] text-[#0E1117]'
                          : 'bg-[#12161E] hover:bg-[#1F2533] border-white/[0.08] text-[#F4F5F7]',
                      ].join(' ')}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* Current session net P&L status bar */}
              <div className="rounded-lg bg-[#12161E] border border-white/[0.06] px-3.5 py-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="text-[#9BA3B4]">Current Session P&amp;L</span>
                  <span
                    className={[
                      'font-mono-num font-semibold',
                      balanceHidden
                        ? 'text-[#F4F5F7]'
                        : sessionNetPnl > 0
                          ? 'text-[#34D399]'
                          : sessionNetPnl < 0
                            ? 'text-[#D1435B]'
                            : 'text-[#F4F5F7]',
                    ].join(' ')}
                  >
                    {formatCUSDT(sessionNetPnl, { hideable: true, showSign: true })} cUSDT
                  </span>
                </div>

                {lossLimit !== null && (
                  <>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1F2533]">
                      <div
                        className={[
                          'h-full rounded-full transition-all duration-200',
                          lossLimitExceeded ? 'bg-[#D1435B]' : 'bg-[#E6B23C]',
                        ].join(' ')}
                        style={{ width: `${limitProgressPct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[12px] font-mono">
                      <span className={lossLimitExceeded ? 'text-[#D1435B] font-semibold' : 'text-[#9BA3B4]'}>
                        {lossLimitExceeded
                          ? 'Loss limit reached for this session'
                          : `${limitProgressPct}% of limit used`}
                      </span>
                      <span className="text-[#9BA3B4]">
                        {lossLimit.toLocaleString('en-US')} max
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Section 4: Keyboard Shortcuts */}
          <section aria-labelledby="prefs-hotkeys-heading" className="space-y-2.5">
            <h3
              id="prefs-hotkeys-heading"
              className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.1em] text-[#E6B23C]"
            >
              <Keyboard strokeWidth={1.85} className="h-3.5 w-3.5" />
              <span>Keyboard Shortcuts</span>
            </h3>

            <div className="overflow-hidden rounded-xl bg-[#171C26] border border-white/[0.08] divide-y divide-white/[0.06]">
              <ToggleRow
                id="pref-hotkeys-enabled"
                label="Enable Global Hotkeys"
                description="Use quick keyboard commands for search and overlay navigation."
                checked={hotkeysEnabled}
                onToggle={() => {
                  setHotkeysEnabled(!hotkeysEnabled);
                  playSfx('toggle');
                }}
              />

              <div
                className={[
                  'divide-y divide-white/[0.05] bg-[#12161E]/60 transition-opacity',
                  hotkeysEnabled ? 'opacity-100' : 'opacity-50',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13.5px]">
                  <span className="text-[#9BA3B4]">Open Quick Search</span>
                  <div className="flex items-center gap-1.5 font-mono text-[12px] text-[#F4F5F7]">
                    <kbd className="rounded bg-[#1F2533] border border-white/[0.12] px-2 py-0.5">
                      ⌘K
                    </kbd>
                    <span className="text-[#9BA3B4]">or</span>
                    <kbd className="rounded bg-[#1F2533] border border-white/[0.12] px-2 py-0.5">
                      /
                    </kbd>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13.5px]">
                  <span className="text-[#9BA3B4]">Navigate &amp; Open Result</span>
                  <div className="flex items-center gap-1.5 font-mono text-[12px] text-[#F4F5F7]">
                    <kbd className="rounded bg-[#1F2533] border border-white/[0.12] px-2 py-0.5">
                      ↑↓
                    </kbd>
                    <kbd className="rounded bg-[#1F2533] border border-white/[0.12] px-2 py-0.5">
                      ↵
                    </kbd>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13.5px]">
                  <span className="text-[#9BA3B4]">Close Active Overlay</span>
                  <kbd className="rounded bg-[#1F2533] border border-white/[0.12] px-2 py-0.5 font-mono text-[12px] text-[#F4F5F7]">
                    Esc
                  </kbd>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Sticky Footer */}
        <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 border-t border-white/[0.08] bg-[#0E1117]/95 backdrop-blur-sm px-5 py-3.5">
          <span className="text-[12.5px] text-[#9BA3B4]">Saved locally in browser</span>
          <button
            type="button"
            onClick={closePreferences}
            className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-5 text-[13.5px] font-semibold text-[#0E1117] transition-colors cursor-pointer active:scale-[0.98]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export default PreferencesModal;
