import React, { useEffect, useState } from 'react';
import { Check, Copy, Moon, Play, Sun, X } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import type { FinnhubStatusSnapshot } from '../services/finnhubStream';
import type { TrailContrast } from '../types/liquidity';
import type { WhaleThresholds } from '../types/market';
import type { AuditStatus, SystemAuditReport } from '../utils/systemAudit';
import { MorphIconToggle } from './MorphIconToggle';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  surgeEnabled: boolean;
  onToggleSurge: () => void;
  onTestWhaleBurst: () => void;
  trailContrast: TrailContrast;
  onTrailContrastChange: (contrast: TrailContrast) => void;
  eulerpoolToken: string;
  eulerpoolSourceMode: 'proxy' | 'token' | 'baseline';
  onSaveEulerpoolToken: (token: string) => void;
  finnhubApiKey: string;
  finnhubStatus: FinnhubStatusSnapshot;
  onSaveFinnhubApiKey: (key: string) => void;
  whaleThresholds: WhaleThresholds;
  onSaveWhaleThresholds: (next: WhaleThresholds) => void;
  paperEquityUsd: number;
  onSavePaperEquity: (equityUsd: number) => void;
  onResetPaperJournal: () => void;
  tutorModel: string;
  onSaveTutorModel: (model: string) => void;
  onResetBaseline: () => void;
  onRunSystemAudit: () => Promise<SystemAuditReport>;
}

function auditBadgeClass(status: AuditStatus): string {
  switch (status) {
    case 'PASS':
      return 'border-[var(--accent-inflow)]/50 bg-[var(--accent-inflow)]/10 text-[var(--accent-inflow)]';
    case 'WARN':
      return 'border-[var(--accent-macro)]/50 bg-[var(--accent-macro)]/10 text-[var(--accent-macro)]';
    case 'FAIL':
    default:
      return 'border-[var(--accent-outflow)]/50 bg-[var(--accent-outflow)]/10 text-[var(--accent-outflow)]';
  }
}

const CONTRAST_OPTIONS: Array<{ value: TrailContrast; label: string }> = [
  { value: 'subtle', label: 'Subtle' },
  { value: 'standard', label: 'Standard' },
  { value: 'crisp', label: 'Crisp' },
];

const TUTOR_MODEL_PRESETS = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-4-neon',
] as const;

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  surgeEnabled,
  onToggleSurge,
  onTestWhaleBurst,
  trailContrast,
  onTrailContrastChange,
  eulerpoolToken,
  eulerpoolSourceMode,
  onSaveEulerpoolToken,
  finnhubApiKey,
  finnhubStatus,
  onSaveFinnhubApiKey,
  whaleThresholds,
  onSaveWhaleThresholds,
  paperEquityUsd,
  onSavePaperEquity,
  onResetPaperJournal,
  tutorModel,
  onSaveTutorModel,
  onResetBaseline,
  onRunSystemAudit,
}) => {
  const { theme, setTheme } = useTheme();
  const [tokenDraft, setTokenDraft] = useState<string>(eulerpoolToken);
  const [finnhubDraft, setFinnhubDraft] = useState<string>(finnhubApiKey);
  const [equityDraft, setEquityDraft] = useState<string>(String(paperEquityUsd));
  const [modelDraft, setModelDraft] = useState<string>(tutorModel);
  const [cryptoThreshDraft, setCryptoThreshDraft] = useState<string>(String(whaleThresholds.crypto));
  const [goldThreshDraft, setGoldThreshDraft] = useState<string>(String(whaleThresholds.gold));
  const [eqThreshDraft, setEqThreshDraft] = useState<string>(String(whaleThresholds.equitiesBonds));
  const [indThreshDraft, setIndThreshDraft] = useState<string>(String(whaleThresholds.indMetals));
  const [auditRunning, setAuditRunning] = useState<boolean>(false);
  const [auditReport, setAuditReport] = useState<SystemAuditReport | null>(null);
  const [auditCopied, setAuditCopied] = useState<boolean>(false);

  useEffect(() => {
    setTokenDraft(eulerpoolToken);
    setFinnhubDraft(finnhubApiKey);
    setEquityDraft(String(paperEquityUsd));
    setModelDraft(tutorModel);
    setCryptoThreshDraft(String(whaleThresholds.crypto));
    setGoldThreshDraft(String(whaleThresholds.gold));
    setEqThreshDraft(String(whaleThresholds.equitiesBonds));
    setIndThreshDraft(String(whaleThresholds.indMetals));
  }, [
    eulerpoolToken,
    finnhubApiKey,
    paperEquityUsd,
    tutorModel,
    whaleThresholds,
    open,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const sourceLabel =
    eulerpoolSourceMode === 'proxy'
      ? 'Proxy (/api/eulerpool)'
      : eulerpoolSourceMode === 'token'
        ? 'User Token (localStorage)'
        : 'Baseline 15m';

  const finnhubLabel = !finnhubStatus.configured
    ? 'Macro Ambient (No Key)'
    : finnhubStatus.connected
      ? finnhubStatus.usMarketOpen
        ? 'WS Live · US Open'
        : 'WS Connected · After Hours'
      : 'Connecting...';

  const handleSaveEquityClick = () => {
    const parsed = Number.parseFloat(equityDraft);
    if (Number.isFinite(parsed) && parsed >= 100) {
      onSavePaperEquity(Math.round(parsed));
    }
  };

  const handleSaveThresholdsClick = () => {
    const parsePos = (raw: string, fallback: number): number => {
      const n = Number.parseFloat(raw);
      return Number.isFinite(n) && n >= 1_000 ? Math.round(n) : fallback;
    };
    onSaveWhaleThresholds({
      crypto: parsePos(cryptoThreshDraft, whaleThresholds.crypto),
      gold: parsePos(goldThreshDraft, whaleThresholds.gold),
      equitiesBonds: parsePos(eqThreshDraft, whaleThresholds.equitiesBonds),
      indMetals: parsePos(indThreshDraft, whaleThresholds.indMetals),
    });
  };

  const handleRunAuditClick = async () => {
    if (auditRunning) return;
    setAuditRunning(true);
    setAuditCopied(false);
    try {
      const report = await onRunSystemAudit();
      setAuditReport(report);
    } finally {
      setAuditRunning(false);
    }
  };

  const handleCopyAuditJson = async () => {
    if (!auditReport) return;
    const text = JSON.stringify(auditReport, null, 2);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setAuditCopied(true);
      window.setTimeout(() => setAuditCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors cleanly
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 px-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-floating max-h-[90vh] w-full max-w-[520px] overflow-y-auto rounded-[var(--radius-panel)] bg-[var(--bg-surface)] text-[var(--text-primary)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <h2
            id="settings-modal-title"
            className="text-[13px] font-semibold tracking-[0.06em] text-[var(--text-primary)] uppercase"
          >
            Terminal, Order-Flow &amp; Tutor Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings modal"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="divide-y divide-[var(--border-hairline)] px-5">
          {/* Appearance / Theme Switch (Mirrors Top Header Toggle) */}
          <div className="flex items-center justify-between gap-4 py-3.5">
            <div>
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                Terminal Appearance
              </div>
              <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                Zero-flicker dark/light palette synced across all canvases, charts &amp; maps.
              </p>
            </div>
            <div
              className="inline-flex shrink-0 gap-0.5 rounded-[var(--radius-panel)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
              role="group"
              aria-label="Theme mode selector"
            >
              <button
                type="button"
                data-testid="settings-theme-dark"
                aria-pressed={theme === 'dark'}
                onClick={() => setTheme('dark')}
                className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] px-2.5 py-1 text-[11px] font-medium transition-colors duration-[160ms] ease-[cubic-bezier(0.2,0,0,1)] ${
                  theme === 'dark'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Moon className="h-3 w-3" strokeWidth={1.75} />
                <span>Dark</span>
              </button>
              <button
                type="button"
                data-testid="settings-theme-light"
                aria-pressed={theme === 'light'}
                onClick={() => setTheme('light')}
                className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] px-2.5 py-1 text-[11px] font-medium transition-colors duration-[160ms] ease-[cubic-bezier(0.2,0,0,1)] ${
                  theme === 'light'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Sun className="h-3 w-3" strokeWidth={1.75} />
                <span>Light</span>
              </button>
            </div>
          </div>

          {/* Flow Surge & Test Whale Burst */}
          <div className="py-3.5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  Simulate Flow Surge
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  Amplifies Z-score magnitudes, accelerates particle velocity 2.35x, and intensifies right-pole wall absorption flashes.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={surgeEnabled}
                aria-label="Simulate Flow Surge"
                onClick={onToggleSurge}
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center border transition-colors duration-150 ${
                  surgeEnabled
                    ? 'border-[var(--accent-inflow)] bg-[var(--accent-inflow)]/20'
                    : 'border-[var(--border-strong)] bg-[var(--bg-app)]'
                }`}
              >
                <span
                  className={`block h-3 w-3 transition-transform duration-150 ${
                    surgeEnabled
                      ? 'translate-x-[18px] bg-[var(--accent-inflow)]'
                      : 'translate-x-[3px] bg-[var(--text-muted)]'
                  }`}
                />
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--border-hairline)]/70 pt-3">
              <div className="text-[11.5px] text-[var(--text-secondary)]">
                Verify oversized whale comets, anchor flashes &amp; live block tape immediately:
              </div>
              <button
                type="button"
                data-testid="settings-test-whale-burst"
                onClick={() => {
                  onTestWhaleBurst();
                  onClose();
                }}
                className="shrink-0 cursor-pointer whitespace-nowrap border border-[var(--accent-macro)]/50 bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[10.5px] font-medium text-[var(--accent-macro)] transition-colors hover:bg-[var(--bg-subtle)]"
              >
                Test Whale Burst
              </button>
            </div>
          </div>

          {/* Per-Pillar Whale Thresholds (USD) */}
          <div className="py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Whale / Block Print Thresholds (USD)
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">localStorage</span>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              Prints at or above threshold trigger oversized 6.5–9px comets, 1.8s anchor flashes, and the Live Block Tape.
            </p>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <label className="block">
                <span className="font-mono text-[10px] text-[var(--text-muted)]">CRYPTO 24/7</span>
                <input
                  type="number"
                  min="1000"
                  step="5000"
                  value={cryptoThreshDraft}
                  onChange={(e) => setCryptoThreshDraft(e.target.value)}
                  data-testid="settings-whale-crypto"
                  className="mt-1 w-full border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-1 font-mono text-[11px] tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="font-mono text-[10px] text-[var(--text-muted)]">GOLD 24/7</span>
                <input
                  type="number"
                  min="1000"
                  step="1000"
                  value={goldThreshDraft}
                  onChange={(e) => setGoldThreshDraft(e.target.value)}
                  data-testid="settings-whale-gold"
                  className="mt-1 w-full border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-1 font-mono text-[11px] tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="font-mono text-[10px] text-[var(--text-muted)]">EQUITIES &amp; BONDS</span>
                <input
                  type="number"
                  min="1000"
                  step="10000"
                  value={eqThreshDraft}
                  onChange={(e) => setEqThreshDraft(e.target.value)}
                  data-testid="settings-whale-equities"
                  className="mt-1 w-full border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-1 font-mono text-[11px] tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="font-mono text-[10px] text-[var(--text-muted)]">IND. METALS</span>
                <input
                  type="number"
                  min="1000"
                  step="5000"
                  value={indThreshDraft}
                  onChange={(e) => setIndThreshDraft(e.target.value)}
                  data-testid="settings-whale-ind-metals"
                  className="mt-1 w-full border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-1 font-mono text-[11px] tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none"
                />
              </label>
            </div>
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={handleSaveThresholdsClick}
                data-testid="settings-whale-thresholds-save"
                className="cursor-pointer whitespace-nowrap border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
              >
                Save Thresholds
              </button>
            </div>
          </div>

          {/* Socratic Tutor Model (Server-Side /api/tutor) */}
          <div className="py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="tutor-model-input"
                className="text-[13px] font-medium text-[var(--text-primary)]"
              >
                Gemini Socratic Tutor Model
              </label>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                Server Route (/api/tutor)
              </span>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              Selects the Gemini model used by the server-side Socratic Tutor. Offline Quant Audit works anytime.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="tutor-model-input"
                type="text"
                value={modelDraft}
                onChange={(e) => setModelDraft(e.target.value)}
                placeholder="gemini-4-hydrogen"
                data-testid="settings-tutor-model-input"
                className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => onSaveTutorModel(modelDraft)}
                data-testid="settings-tutor-model-save"
                className="cursor-pointer whitespace-nowrap border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
              >
                Apply Model
              </button>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {TUTOR_MODEL_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setModelDraft(preset);
                    onSaveTutorModel(preset);
                  }}
                  className={`cursor-pointer border px-2 py-0.5 font-mono text-[9.5px] transition-colors ${
                    tutorModel === preset
                      ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-app)] text-[var(--accent-macro)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Finnhub Free WebSocket Key (Live TradFi Order-Flow during US Market Hours) */}
          <div className="py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="finnhub-api-key-input"
                className="text-[13px] font-medium text-[var(--text-primary)]"
              >
                Finnhub Free WebSocket Key
              </label>
              <span
                className={`font-mono text-[10px] tabular-nums ${
                  finnhubStatus.connected && finnhubStatus.usMarketOpen
                    ? 'text-[var(--accent-inflow)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {finnhubLabel}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              Streams live trades for <span className="font-mono text-[var(--text-secondary)]">SPY, QQQ, TLT, GLD, CPER, SLV, UUP</span> during US market hours. Without a key, TradFi pillars remain honestly in Macro Ambient mode.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="finnhub-api-key-input"
                type="password"
                value={finnhubDraft}
                onChange={(e) => setFinnhubDraft(e.target.value)}
                placeholder="Optional Finnhub token (localStorage)"
                autoComplete="off"
                data-testid="settings-finnhub-key-input"
                className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--accent-macro)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => onSaveFinnhubApiKey(finnhubDraft)}
                data-testid="settings-finnhub-key-save"
                className="cursor-pointer whitespace-nowrap border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
              >
                Save
              </button>
              {finnhubApiKey && (
                <button
                  type="button"
                  onClick={() => {
                    setFinnhubDraft('');
                    onSaveFinnhubApiKey('');
                  }}
                  className="cursor-pointer whitespace-nowrap border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Optional Eulerpool 15m Token stored in localStorage */}
          <div className="py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="eulerpool-token-input"
                className="text-[13px] font-medium text-[var(--text-primary)]"
              >
                Eulerpool 15m Token
              </label>
              <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                {sourceLabel}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              Optional token stored locally for Tier-2 15m TradFi quotes when no <span className="font-mono text-[var(--text-secondary)]">/api/eulerpool</span> proxy is deployed.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="eulerpool-token-input"
                type="password"
                value={tokenDraft}
                onChange={(e) => setTokenDraft(e.target.value)}
                placeholder="Leave blank for Baseline 15m"
                autoComplete="off"
                className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--accent-macro)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => onSaveEulerpoolToken(tokenDraft)}
                className="cursor-pointer whitespace-nowrap border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
              >
                Save
              </button>
              {eulerpoolToken && (
                <button
                  type="button"
                  onClick={() => {
                    setTokenDraft('');
                    onSaveEulerpoolToken('');
                  }}
                  className="cursor-pointer whitespace-nowrap border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Paper Account Equity (FIFO Journal) */}
          <div className="py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="paper-equity-input"
                className="text-[13px] font-medium text-[var(--text-primary)]"
              >
                Paper Account Equity (USD)
              </label>
              <span className="font-mono text-[10px] tabular-nums text-[var(--accent-macro)]">
                Maker 2bp · Taker 5bp
              </span>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              Base capital for FIFO paper sizing (Equity × Risk % × Gate 0 Multiplier). Persisted in localStorage.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="paper-equity-input"
                type="number"
                min="100"
                step="1000"
                value={equityDraft}
                onChange={(e) => setEquityDraft(e.target.value)}
                data-testid="settings-paper-equity-input"
                className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveEquityClick}
                data-testid="settings-paper-equity-save"
                className="cursor-pointer whitespace-nowrap border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
              >
                Save
              </button>
              <button
                type="button"
                onClick={onResetPaperJournal}
                data-testid="settings-paper-journal-reset"
                className="cursor-pointer whitespace-nowrap border border-[var(--accent-outflow)]/40 bg-[var(--bg-app)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--accent-outflow)] transition-colors hover:bg-[var(--accent-outflow)]/10"
              >
                Reset Ledger
              </button>
            </div>
          </div>

          {/* Comet Trail Contrast */}
          <div className="flex items-center justify-between gap-4 py-3.5">
            <div>
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                Comet Trail Contrast
              </div>
              <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                Adjusts tail luminance on the flow canvas.
              </p>
            </div>
            <div
              className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5"
              role="group"
              aria-label="Comet trail contrast"
            >
              {CONTRAST_OPTIONS.map((opt) => {
                const active = opt.value === trailContrast;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onTrailContrastChange(opt.value)}
                    aria-pressed={active}
                    className={`cursor-pointer whitespace-nowrap px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-[var(--border-hairline)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Built-In Non-Destructive System Diagnostics Runner */}
          <div className="py-3.5" data-testid="settings-system-diagnostics">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  System Diagnostics Runner
                </div>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  Non-destructive self-test across Inferno Core math, FIFO sandbox, live feeds, geometry/layout, and Agent/Memory guardrails.
                </p>
              </div>
              <button
                type="button"
                disabled={auditRunning}
                onClick={() => void handleRunAuditClick()}
                data-testid="settings-run-system-audit"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border border-[var(--accent-macro)]/50 bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[10.5px] font-medium text-[var(--accent-macro)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                <Play className="h-3 w-3" />
                <span>{auditRunning ? 'Running Audit...' : 'Run Full System Audit'}</span>
              </button>
            </div>

            {auditReport && (
              <div className="mt-3 border border-[var(--border-hairline)] bg-[var(--bg-app)] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[9.5px] tabular-nums">
                    <span
                      data-testid="settings-audit-overall-status"
                      className={`border px-1.5 py-0.5 font-semibold ${auditBadgeClass(auditReport.status)}`}
                    >
                      {auditReport.status}
                    </span>
                    <span className={`border px-1.5 py-0.5 ${auditBadgeClass(auditReport.suites.suiteA_infernoCore.status)}`}>
                      A:CORE {auditReport.suites.suiteA_infernoCore.status}
                    </span>
                    <span className={`border px-1.5 py-0.5 ${auditBadgeClass(auditReport.suites.suiteB_fifoJournal.status)}`}>
                      B:FIFO {auditReport.suites.suiteB_fifoJournal.status}
                    </span>
                    <span className={`border px-1.5 py-0.5 ${auditBadgeClass(auditReport.suites.suiteC_liveFeeds.status)}`}>
                      C:FEEDS {auditReport.suites.suiteC_liveFeeds.status}
                    </span>
                    <span className={`border px-1.5 py-0.5 ${auditBadgeClass(auditReport.suites.suiteD_geometryAndLayout.status)}`}>
                      D:UI/GEO {auditReport.suites.suiteD_geometryAndLayout.status}
                    </span>
                    <span
                      data-testid="settings-audit-suite-e"
                      className={`border px-1.5 py-0.5 ${auditBadgeClass(auditReport.suites.suiteE_memoryAndAgent.status)}`}
                    >
                      E:AGENT {auditReport.suites.suiteE_memoryAndAgent.status}
                    </span>
                    <span
                      data-testid="settings-audit-suite-f"
                      className={`border px-1.5 py-0.5 ${auditBadgeClass(auditReport.suites.suiteF_attributionEmCatalysts.status)}`}
                    >
                      F:ATTR/EM {auditReport.suites.suiteF_attributionEmCatalysts.status}
                    </span>
                    <span className="text-[var(--text-muted)]">{auditReport.durationMs}ms</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopyAuditJson()}
                    data-testid="settings-copy-audit-json"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[9.5px] text-[var(--text-primary)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:border-[var(--accent-macro)]/50 hover:text-[var(--accent-macro)]"
                  >
                    <MorphIconToggle
                      active={auditCopied}
                      sizeClassName="h-3 w-3"
                      primary={<Copy className="h-3 w-3" strokeWidth={1.75} />}
                      secondary={<Check className="h-3 w-3 text-[var(--accent-inflow)]" strokeWidth={2} />}
                    />
                    <span className={auditCopied ? 'text-[var(--accent-inflow)]' : ''}>
                      {auditCopied ? 'Copied' : 'Copy Audit JSON'}
                    </span>
                  </button>
                </div>

                <pre
                  data-testid="settings-audit-json"
                  className="mt-2 max-h-[220px] overflow-auto bg-[var(--bg-app)] font-mono text-[10px] leading-relaxed tabular-nums text-[var(--text-secondary)]"
                >
                  {JSON.stringify(auditReport, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3">
          <button
            type="button"
            onClick={onResetBaseline}
            className="cursor-pointer text-[12px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
          >
            Reset to Baseline
          </button>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
