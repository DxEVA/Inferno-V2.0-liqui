import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  Play,
  ShieldCheck,
  Smartphone,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { usePwaInstall } from '../hooks/usePwaInstall';
import type { FinnhubStatusSnapshot } from '../services/finnhubStream';
import {
  testUserGeminiKeyDirect,
  type TestUserGeminiKeyResult,
} from '../services/socraticTutorService';
import {
  applyWorkspaceBackup,
  downloadWorkspaceBackupFile,
  exportWorkspaceSnapshot,
  formatRelativeBackupTime,
  getLastBackupTimestamp,
  parseAndValidateBackup,
  type WorkspaceBackupSnapshot,
  type WorkspaceBackupSummary,
  type WorkspaceRestoreMode,
} from '../services/workspaceBackup';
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
  userGeminiKey: string;
  onSaveUserGeminiKey: (key: string) => void;
  focusSection?: 'byok' | null;
  onFocusSectionConsumed?: () => void;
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
  'gemini-2.5-flash',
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
  userGeminiKey,
  onSaveUserGeminiKey,
  focusSection = null,
  onFocusSectionConsumed,
  onResetBaseline,
  onRunSystemAudit,
}) => {
  const { theme, setTheme } = useTheme();
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePwaInstall();
  const [tokenDraft, setTokenDraft] = useState<string>(eulerpoolToken);
  const [finnhubDraft, setFinnhubDraft] = useState<string>(finnhubApiKey);
  const [equityDraft, setEquityDraft] = useState<string>(String(paperEquityUsd));
  const [modelDraft, setModelDraft] = useState<string>(tutorModel);
  const [byokDraft, setByokDraft] = useState<string>(userGeminiKey);
  const [showByokKey, setShowByokKey] = useState<boolean>(false);
  const [byokTesting, setByokTesting] = useState<boolean>(false);
  const [byokTestResult, setByokTestResult] = useState<TestUserGeminiKeyResult | null>(null);
  const [byokSavedNotice, setByokSavedNotice] = useState<string | null>(null);
  const byokSectionRef = useRef<HTMLDivElement | null>(null);
  const byokInputRef = useRef<HTMLInputElement | null>(null);
  const [cryptoThreshDraft, setCryptoThreshDraft] = useState<string>(String(whaleThresholds.crypto));
  const [goldThreshDraft, setGoldThreshDraft] = useState<string>(String(whaleThresholds.gold));
  const [eqThreshDraft, setEqThreshDraft] = useState<string>(String(whaleThresholds.equitiesBonds));
  const [indThreshDraft, setIndThreshDraft] = useState<string>(String(whaleThresholds.indMetals));
  const [auditRunning, setAuditRunning] = useState<boolean>(false);
  const [auditReport, setAuditReport] = useState<SystemAuditReport | null>(null);
  const [auditCopied, setAuditCopied] = useState<boolean>(false);

  // Workspace Backup / Restore / Merge & PWA Install state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => getLastBackupTimestamp());
  const [backupCopied, setBackupCopied] = useState<boolean>(false);
  const [pasteOpen, setPasteOpen] = useState<boolean>(false);
  const [pasteDraft, setPasteDraft] = useState<string>('');
  const [pendingRestore, setPendingRestore] = useState<{
    snapshot: WorkspaceBackupSnapshot;
    summary: WorkspaceBackupSummary;
    sourceLabel: string;
  } | null>(null);
  const [restoreMode, setRestoreMode] = useState<WorkspaceRestoreMode>('merge');
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [installPromptBusy, setInstallPromptBusy] = useState<boolean>(false);

  useEffect(() => {
    setTokenDraft(eulerpoolToken);
    setFinnhubDraft(finnhubApiKey);
    setEquityDraft(String(paperEquityUsd));
    setModelDraft(tutorModel);
    setByokDraft(userGeminiKey);
    setCryptoThreshDraft(String(whaleThresholds.crypto));
    setGoldThreshDraft(String(whaleThresholds.gold));
    setEqThreshDraft(String(whaleThresholds.equitiesBonds));
    setIndThreshDraft(String(whaleThresholds.indMetals));
    if (open) {
      setLastBackupAt(getLastBackupTimestamp());
      setBackupError(null);
    } else {
      setShowByokKey(false);
    }
  }, [
    eulerpoolToken,
    finnhubApiKey,
    paperEquityUsd,
    tutorModel,
    userGeminiKey,
    whaleThresholds,
    open,
  ]);

  useEffect(() => {
    if (!open || focusSection !== 'byok') return;
    const rafId = window.requestAnimationFrame(() => {
      byokSectionRef.current?.scrollIntoView({ behavior: 'instant', block: 'start' });
      byokInputRef.current?.focus({ preventScroll: true });
      onFocusSectionConsumed?.();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [open, focusSection, onFocusSectionConsumed]);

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

  const copyTextWithFallback = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall back to execCommand when Clipboard API is blocked (e.g. iframe sandbox)
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(ta);
      return copied;
    } catch {
      return false;
    }
  };

  const formatPlural = (count: number, singular: string, plural: string): string =>
    `${count} ${count === 1 ? singular : plural}`;

  const handleCopyAuditJson = async () => {
    if (!auditReport) return;
    const text = JSON.stringify(auditReport, null, 2);
    const ok = await copyTextWithFallback(text);
    if (ok) {
      setAuditCopied(true);
      window.setTimeout(() => setAuditCopied(false), 2000);
    }
  };

  const handleExportWorkspaceJson = () => {
    setBackupError(null);
    const snapshot = exportWorkspaceSnapshot({ recordTimestamp: true });
    const filename = downloadWorkspaceBackupFile(snapshot);
    setLastBackupAt(getLastBackupTimestamp());
    setBackupNotice(
      `Exported ${filename} (${formatPlural(snapshot.paperJournal.closedTrades.length, 'closed trade', 'closed trades')} · ${formatPlural(snapshot.paperJournal.openLots.length, 'open lot', 'open lots')}).`
    );
  };

  const handleCopyWorkspaceJson = async () => {
    setBackupError(null);
    const snapshot = exportWorkspaceSnapshot({ recordTimestamp: false });
    const text = JSON.stringify(snapshot, null, 2);
    const ok = await copyTextWithFallback(text);
    if (ok) {
      exportWorkspaceSnapshot({ recordTimestamp: true });
      setLastBackupAt(getLastBackupTimestamp());
      setBackupCopied(true);
      setBackupNotice('Workspace snapshot JSON copied to clipboard.');
      window.setTimeout(() => setBackupCopied(false), 2000);
    } else {
      setBackupError('Clipboard permission denied. Use Export .json instead.');
    }
  };

  const stageBackupTextForPreview = (rawText: string, sourceLabel: string) => {
    setBackupError(null);
    setBackupNotice(null);
    const result = parseAndValidateBackup(rawText);
    if (!result.ok) {
      setPendingRestore(null);
      setBackupError(result.error);
      return;
    }
    setRestoreMode('merge');
    setPendingRestore({
      snapshot: result.snapshot,
      summary: result.summary,
      sourceLabel,
    });
  };

  const handleBackupFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      stageBackupTextForPreview(text, file.name);
    } catch {
      setBackupError('Unable to read the selected .json file.');
    }
  };

  const handleConfirmRestore = () => {
    if (!pendingRestore) return;
    const outcome = applyWorkspaceBackup(pendingRestore.snapshot, restoreMode);
    if (!outcome.ok) {
      setBackupError(outcome.error);
      return;
    }
    const { applied } = outcome;
    setPendingRestore(null);
    setPasteDraft('');
    setPasteOpen(false);
    setBackupError(null);
    const verb = restoreMode === 'merge' ? 'Merged' : 'Replaced';
    setBackupNotice(
      `${verb} workspace cleanly · ${formatPlural(applied.paperJournal.closedTrades.length, 'closed trade', 'closed trades')} · ${formatPlural(applied.paperJournal.openLots.length, 'open lot', 'open lots')} · ${formatPlural(applied.tradeMemory.activeRules.length, 'Desk Rule', 'Desk Rules')}.`
    );
  };

  const handlePwaInstallClick = async () => {
    if (installPromptBusy || !isInstallable) return;
    setInstallPromptBusy(true);
    try {
      await promptInstall();
    } finally {
      setInstallPromptBusy(false);
    }
  };

  const handleSaveByokKeyClick = () => {
    const cleaned = byokDraft.trim();
    onSaveUserGeminiKey(cleaned);
    setByokDraft(cleaned);
    setByokTestResult(null);
    setByokSavedNotice(
      cleaned ? 'Key saved locally — Socratic Tutor will call Google directly from your browser.' : 'Personal key removed — reverted to server route.'
    );
  };

  const handleClearByokKeyClick = () => {
    setByokDraft('');
    setShowByokKey(false);
    setByokTestResult(null);
    onSaveUserGeminiKey('');
    setByokSavedNotice('Personal key cleared — Tutor reverted to server proxy.');
  };

  const handleTestByokKeyClick = async () => {
    const keyToTest = byokDraft.trim() || userGeminiKey.trim();
    if (byokTesting) return;
    setByokTesting(true);
    setByokSavedNotice(null);
    try {
      const result = await testUserGeminiKeyDirect(keyToTest, modelDraft.trim() || tutorModel);
      setByokTestResult(result);
    } finally {
      setByokTesting(false);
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

          {/* Workspace Sync, Durability & Standalone PWA Install */}
          <div className="py-3.5" data-testid="settings-workspace-sync">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Workspace Sync &amp; Durability
              </span>
              <span
                data-testid="settings-last-backup"
                className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]"
              >
                Last backup: {formatRelativeBackupTime(lastBackupAt)}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              Portable <span className="font-mono text-[var(--text-secondary)]">schema v1</span> backup for FIFO ledger, campaigns, Trade Memory, Desk Rules &amp; preferences.{' '}
              <span className="text-[var(--text-secondary)]">API keys are excluded for security.</span>
            </p>

            {/* Export / Import Controls */}
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportWorkspaceJson}
                data-testid="settings-backup-export"
                className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[10.5px] font-medium text-[var(--text-primary)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:border-[var(--border-strong)]"
              >
                <Download className="h-3 w-3" strokeWidth={1.75} />
                <span>Export .json</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyWorkspaceJson()}
                data-testid="settings-backup-copy"
                className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[10.5px] font-medium text-[var(--text-primary)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:border-[var(--border-strong)]"
              >
                <MorphIconToggle
                  active={backupCopied}
                  sizeClassName="h-3 w-3"
                  primary={<Copy className="h-3 w-3" strokeWidth={1.75} />}
                  secondary={<Check className="h-3 w-3 text-[var(--accent-inflow)]" strokeWidth={2} />}
                />
                <span className={backupCopied ? 'text-[var(--accent-inflow)]' : ''}>
                  {backupCopied ? 'Copied' : 'Copy JSON'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                data-testid="settings-backup-import-btn"
                className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[10.5px] font-medium text-[var(--text-primary)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:border-[var(--accent-macro)]/50 hover:text-[var(--accent-macro)]"
              >
                <Upload className="h-3 w-3" strokeWidth={1.75} />
                <span>Import .json</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleBackupFileSelected(e)}
                data-testid="settings-backup-file-input"
                className="sr-only"
                aria-label="Import workspace JSON backup file"
              />

              <button
                type="button"
                onClick={() => {
                  setPasteOpen((prev) => !prev);
                  setBackupError(null);
                }}
                aria-expanded={pasteOpen}
                data-testid="settings-backup-paste-toggle"
                className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border px-2.5 py-1.5 font-mono text-[10.5px] font-medium transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] ${
                  pasteOpen
                    ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-subtle)] text-[var(--accent-macro)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <ClipboardPaste className="h-3 w-3" strokeWidth={1.75} />
                <span>Paste JSON</span>
              </button>
            </div>

            {/* Collapsible Paste JSON Fallback */}
            {pasteOpen && (
              <div className="mt-2.5 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] p-2.5">
                <textarea
                  value={pasteDraft}
                  onChange={(e) => setPasteDraft(e.target.value)}
                  rows={4}
                  placeholder='Paste exported Inferno V2 snapshot JSON ({"schemaVersion": 1, ...})'
                  data-testid="settings-backup-paste-input"
                  className="w-full resize-y rounded-[var(--radius-chip)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--accent-macro)] focus:outline-none"
                />
                <div className="mt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPasteOpen(false);
                      setPasteDraft('');
                      setBackupError(null);
                    }}
                    className="cursor-pointer rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[10px] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={pasteDraft.trim().length === 0}
                    onClick={() => stageBackupTextForPreview(pasteDraft, 'Pasted JSON')}
                    data-testid="settings-backup-validate"
                    className="cursor-pointer rounded-[var(--radius-control)] border border-[var(--accent-macro)]/50 bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[10px] font-medium text-[var(--accent-macro)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                  >
                    Validate Backup
                  </button>
                </div>
              </div>
            )}

            {/* Inline Validation Error */}
            {backupError && (
              <div
                role="alert"
                data-testid="settings-backup-error"
                className="mt-2.5 flex items-start gap-2 rounded-[var(--radius-control)] border border-[var(--accent-outflow)]/45 bg-[var(--accent-outflow)]/10 px-2.5 py-2 text-[11px] text-[var(--accent-outflow)]"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>{backupError}</span>
              </div>
            )}

            {/* Inline Restore Confirmation Preview */}
            {pendingRestore && (
              <div
                data-testid="settings-backup-preview"
                className="mt-2.5 rounded-[var(--radius-control)] border border-[var(--accent-macro)]/45 bg-[var(--bg-app)] p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10.5px] font-semibold tabular-nums text-[var(--text-primary)]">
                    Found {formatPlural(pendingRestore.summary.closedTradesCount, 'closed trade', 'closed trades')} ·{' '}
                    {formatPlural(pendingRestore.summary.openLotsCount, 'open lot', 'open lots')} ·{' '}
                    {formatPlural(pendingRestore.summary.rulesCount, 'Desk Rule', 'Desk Rules')}
                  </span>
                  <span className="font-mono text-[9.5px] text-[var(--text-muted)]">
                    {pendingRestore.sourceLabel}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2">
                  <div
                    className="inline-flex gap-0.5 rounded-[var(--radius-panel)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
                    role="group"
                    aria-label="Restore mode"
                  >
                    <button
                      type="button"
                      aria-pressed={restoreMode === 'merge'}
                      onClick={() => setRestoreMode('merge')}
                      data-testid="settings-backup-mode-merge"
                      className={`cursor-pointer rounded-[var(--radius-control)] px-2 py-0.5 font-mono text-[10px] font-medium transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] ${
                        restoreMode === 'merge'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Merge
                    </button>
                    <button
                      type="button"
                      aria-pressed={restoreMode === 'replace'}
                      onClick={() => setRestoreMode('replace')}
                      data-testid="settings-backup-mode-replace"
                      className={`cursor-pointer rounded-[var(--radius-control)] px-2 py-0.5 font-mono text-[10px] font-medium transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] ${
                        restoreMode === 'replace'
                          ? 'bg-[var(--bg-surface)] text-[var(--accent-outflow)] shadow-xs'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Replace
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPendingRestore(null)}
                      data-testid="settings-backup-cancel"
                      className="cursor-pointer rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[10px] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmRestore}
                      data-testid="settings-backup-confirm"
                      className="cursor-pointer rounded-[var(--radius-control)] border border-[var(--accent-inflow)]/50 bg-[var(--accent-inflow)]/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-[var(--accent-inflow)] transition-colors hover:bg-[var(--accent-inflow)]/25"
                    >
                      Confirm Restore
                    </button>
                  </div>
                </div>
                <p className="mt-1.5 text-[10.5px] text-[var(--text-muted)]">
                  {restoreMode === 'merge'
                    ? 'Merge deduplicates trades/lots by ID and unions up to 3 Desk Rules while keeping your local records.'
                    : 'Replace overwrites local ledger, Trade Memory, and preferences (auto-rolls back on write error).'}
                </p>
              </div>
            )}

            {/* Inline Success Notice */}
            {backupNotice && !backupError && (
              <div
                data-testid="settings-backup-success"
                className="mt-2.5 flex items-start gap-2 rounded-[var(--radius-control)] border border-[var(--accent-inflow)]/40 bg-[var(--accent-inflow)]/10 px-2.5 py-1.5 text-[11px] text-[var(--accent-inflow)]"
              >
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>{backupNotice}</span>
              </div>
            )}

            {/* Standalone Home-Screen PWA Row */}
            <div
              data-testid="settings-pwa-install-row"
              className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)]/70 pt-2.5"
            >
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                <Smartphone className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
                <span>Standalone Home-Screen App</span>
              </div>

              {isInstalled ? (
                <span
                  data-testid="settings-pwa-standalone-badge"
                  className="inline-flex items-center gap-1 rounded-[var(--radius-chip)] border border-[var(--accent-inflow)]/45 bg-[var(--accent-inflow)]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--accent-inflow)]"
                >
                  <Check className="h-3 w-3" strokeWidth={2} />
                  <span>Installed · Standalone Mode</span>
                </span>
              ) : isInstallable ? (
                <button
                  type="button"
                  disabled={installPromptBusy}
                  onClick={() => void handlePwaInstallClick()}
                  data-testid="settings-pwa-install-btn"
                  className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--accent-macro)]/50 bg-[var(--bg-app)] px-2.5 py-1 font-mono text-[10px] font-medium text-[var(--accent-macro)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                >
                  <Download className="h-3 w-3" strokeWidth={1.75} />
                  <span>Install App to Home Screen</span>
                </button>
              ) : isIOS ? (
                <span
                  data-testid="settings-pwa-ios-hint"
                  className="font-mono text-[10px] text-[var(--text-muted)]"
                >
                  Safari: Share → Add to Home Screen
                </span>
              ) : (
                <span
                  data-testid="settings-pwa-ready-status"
                  className="font-mono text-[10px] text-[var(--text-muted)]"
                >
                  PWA Ready · Browser Install Menu
                </span>
              )}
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

          {/* Gemini API Key · Optional BYOK (Direct from Browser) */}
          <div
            ref={byokSectionRef}
            data-testid="settings-byok-gemini"
            className="py-3.5"
          >
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="byok-gemini-key-input"
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)]"
              >
                <KeyRound className="h-3.5 w-3.5 text-[var(--accent-macro)]" strokeWidth={1.75} />
                <span>Gemini API Key · Optional BYOK</span>
              </label>
              <span
                data-testid="settings-byok-mode-badge"
                className={`rounded-[var(--radius-chip)] border px-1.5 py-0.5 font-mono text-[9.5px] font-medium ${
                  userGeminiKey
                    ? 'border-[var(--accent-inflow)]/45 bg-[var(--accent-inflow)]/10 text-[var(--accent-inflow)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)]'
                }`}
              >
                {userGeminiKey ? 'BYOK DIRECT ACTIVE' : 'SERVER PROXY DEFAULT'}
              </span>
            </div>

            <div className="mt-2 flex items-center gap-1.5">
              <div className="relative flex min-w-0 flex-1 items-center">
                <input
                  ref={byokInputRef}
                  id="byok-gemini-key-input"
                  type={showByokKey ? 'text' : 'password'}
                  value={byokDraft}
                  onChange={(e) => {
                    setByokDraft(e.target.value);
                    setByokSavedNotice(null);
                  }}
                  placeholder="AIza..."
                  autoComplete="off"
                  spellCheck={false}
                  data-testid="settings-byok-input"
                  className="w-full rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] py-1.5 pr-8 pl-2.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--accent-macro)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowByokKey((prev) => !prev)}
                  aria-label={showByokKey ? 'Hide Gemini API key' : 'Show Gemini API key'}
                  data-testid="settings-byok-toggle-visibility"
                  className="absolute right-1.5 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[var(--radius-chip)] text-[var(--text-muted)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:text-[var(--text-primary)]"
                >
                  {showByokKey ? (
                    <EyeOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                  ) : (
                    <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                  )}
                </button>
              </div>
              <button
                type="button"
                onClick={handleSaveByokKeyClick}
                data-testid="settings-byok-save"
                className="cursor-pointer whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[10.5px] font-medium text-[var(--text-primary)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:border-[var(--border-strong)]"
              >
                Save Key
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={byokTesting || (byokDraft.trim().length === 0 && userGeminiKey.length === 0)}
                  onClick={() => void handleTestByokKeyClick()}
                  data-testid="settings-byok-test"
                  className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--accent-macro)]/50 bg-[var(--bg-app)] px-2.5 py-1 font-mono text-[10px] font-medium text-[var(--accent-macro)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:bg-[var(--bg-subtle)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span>{byokTesting ? 'Testing...' : 'Test Key'}</span>
                </button>
                {(userGeminiKey.length > 0 || byokDraft.length > 0) && (
                  <button
                    type="button"
                    onClick={handleClearByokKeyClick}
                    data-testid="settings-byok-clear"
                    className="cursor-pointer whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1 font-mono text-[10px] font-medium text-[var(--text-muted)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:text-[var(--text-primary)]"
                  >
                    Clear
                  </button>
                )}
              </div>

              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="settings-byok-aistudio-link"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-macro)] transition-colors hover:underline"
              >
                <span>Get a free Gemini API key in Google AI Studio</span>
                <ExternalLink className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              </a>
            </div>

            {byokTestResult && (
              <div
                role="status"
                data-testid="settings-byok-status"
                className={`mt-2 flex items-start gap-2 rounded-[var(--radius-control)] border px-2.5 py-1.5 font-mono text-[10.5px] ${
                  byokTestResult.ok
                    ? 'border-[var(--accent-inflow)]/45 bg-[var(--accent-inflow)]/10 text-[var(--accent-inflow)]'
                    : 'border-[var(--accent-outflow)]/45 bg-[var(--accent-outflow)]/10 text-[var(--accent-outflow)]'
                }`}
              >
                {byokTestResult.ok ? (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                )}
                <span className="break-words">
                  {byokTestResult.ok ? byokTestResult.label : byokTestResult.error || byokTestResult.label}
                </span>
              </div>
            )}

            {byokSavedNotice && !byokTestResult && (
              <div
                data-testid="settings-byok-status"
                className="mt-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[10px] text-[var(--text-secondary)]"
              >
                {byokSavedNotice}
              </div>
            )}

            <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
              Stored locally in this browser only. Calls Google directly from your device—never sent to this server.
            </p>
          </div>

          {/* Socratic Tutor Model */}
          <div className="py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="tutor-model-input"
                className="text-[13px] font-medium text-[var(--text-primary)]"
              >
                Gemini Socratic Tutor Model
              </label>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {userGeminiKey ? 'Direct Browser (BYOK)' : 'Server Route (/api/tutor)'}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              Selects the Gemini model used by the Socratic Tutor. Auto-falls back to <span className="font-mono text-[var(--text-secondary)]">gemini-2.5-flash</span> if a preview model is unavailable in BYOK mode.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="tutor-model-input"
                type="text"
                value={modelDraft}
                onChange={(e) => setModelDraft(e.target.value)}
                placeholder="gemini-4-hydrogen"
                data-testid="settings-tutor-model-input"
                className="min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => onSaveTutorModel(modelDraft)}
                data-testid="settings-tutor-model-save"
                className="cursor-pointer whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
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
                  className={`cursor-pointer rounded-[var(--radius-chip)] border px-2 py-0.5 font-mono text-[9.5px] transition-colors ${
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
                    <span
                      data-testid="settings-audit-suite-g"
                      className={`border px-1.5 py-0.5 ${auditBadgeClass(auditReport.suites.suiteG_durabilityAndPwa.status)}`}
                    >
                      G:PWA/SYNC {auditReport.suites.suiteG_durabilityAndPwa.status}
                    </span>
                    <span
                      data-testid="settings-audit-suite-h"
                      className={`border px-1.5 py-0.5 ${auditBadgeClass(auditReport.suites.suiteH_derivativesGravity.status)}`}
                    >
                      H:DERIV {auditReport.suites.suiteH_derivativesGravity.status}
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
