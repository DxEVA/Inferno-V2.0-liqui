import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUp, RotateCcw, X } from 'lucide-react';
import { parseOfflineChartCommands } from '../quant/chartAnnotations';
import {
  generateOfflineCraneSocraticReply,
  parseOfflineCraneCommands,
  type CraneAuditCardData,
  type CraneRadarTableData,
} from '../quant/craneAuditRunner';
import type { GateStatus, InfernoInterval } from '../quant/types';
import { formatCryptoPrice } from '../services/cryptoUniverse';
import {
  generateOfflineSocraticReply,
  generateOfflineToolSocraticReply,
  isTutorTelemetrySynced,
  requestGeminiTutorReply,
  type TutorChatMessage,
  type TutorRichAttachment,
  type TutorTelemetryContext,
  type TutorToolCallItem,
  type TutorToolExecutionBundle,
} from '../services/socraticTutorService';

interface SocraticTutorDrawerProps {
  open: boolean;
  docked?: boolean;
  onClose: () => void;
  telemetry: TutorTelemetryContext;
  tutorModel: string;
  messages: TutorChatMessage[];
  onMessagesChange: React.Dispatch<React.SetStateAction<TutorChatMessage[]>>;
  engineMode: 'GEMINI' | 'OFFLINE';
  onEngineModeChange: (mode: 'GEMINI' | 'OFFLINE', userInitiated?: boolean) => void;
  serverConfigured: boolean | null;
  onExecuteChartTools?: (
    calls: TutorToolCallItem[]
  ) => Promise<TutorToolExecutionBundle> | TutorToolExecutionBundle;
  onLoadSymbolOnDesk?: (symbol: string, interval?: InfernoInterval) => void;
}

const STARTER_CHIPS = [
  'Run Crane Audit',
  'Scan Crypto Radar',
  'Audit Current Setup',
  'Mark Trendline & S/R',
  'Pin POC / VAH / VAL',
  'Mark Nearest OB',
  'Clear Drawings',
] as const;

const TOOL_DISPLAY_LABELS: Record<string, string> = {
  mark_trendline: 'Trendline',
  mark_support_resistance: 'S/R',
  mark_volume_profile: 'POC / VA',
  mark_order_blocks: 'OB / FVG',
  clear_annotations: 'Clear',
  run_crane_strike_audit: 'Crane Audit',
  scan_crane_radar: 'Crypto Radar',
};

function craneStateBadgeClass(state: string): string {
  switch (state) {
    case 'STRIKE':
      return 'border-[var(--accent-inflow)]/50 bg-[var(--accent-inflow)]/15 text-[var(--accent-inflow)]';
    case 'ARMED':
      return 'border-[var(--accent-macro)]/55 bg-[var(--accent-macro)]/15 text-[var(--accent-macro)]';
    case 'STALKING':
      return 'border-[var(--accent-macro)]/35 bg-[var(--accent-macro)]/8 text-[var(--accent-macro)]';
    case 'DORMANT':
    default:
      return 'border-[var(--accent-outflow)]/40 bg-[var(--accent-outflow)]/10 text-[var(--accent-outflow)]';
  }
}

function gatePillClass(status: GateStatus): string {
  switch (status) {
    case 'PASS':
      return 'border-[var(--accent-inflow)]/45 text-[var(--accent-inflow)]';
    case 'WARN':
      return 'border-[var(--accent-macro)]/45 text-[var(--accent-macro)]';
    case 'VETO':
      return 'border-[var(--accent-outflow)]/50 text-[var(--accent-outflow)]';
    case 'BLOCKED':
    default:
      return 'border-[var(--border-hairline)] text-[var(--text-muted)]';
  }
}

const CraneAuditInlineCard: React.FC<{
  audit: CraneAuditCardData;
  onLoadOnDesk?: (symbol: string, interval?: InfernoInterval) => void;
}> = ({ audit, onLoadOnDesk }) => {
  const showGeometry =
    audit.geometry && (audit.state === 'ARMED' || audit.state === 'STRIKE' || audit.geometry.netRR > 0);

  return (
    <div
      data-testid="tutor-crane-audit-card"
      className="my-2 border border-[var(--border-hairline)] bg-[var(--bg-app)] p-2.5 font-mono text-[10.5px] tabular-nums"
    >
      {/* Top Header: Symbol / Interval + State Pill + Score */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--border-hairline)] pb-2">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-[var(--text-primary)]">
            {audit.symbol} · {audit.interval}
          </span>
          <span className="text-[9.5px] text-[var(--text-muted)]">({audit.htfInterval} HTF)</span>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={`border px-1.5 py-px text-[9.5px] font-semibold tracking-[0.04em] ${craneStateBadgeClass(audit.state)}`}
          >
            {audit.state}
          </span>
          <span className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-px text-[9.5px] text-[var(--accent-macro)]">
            SCORE {audit.craneScore}/100
          </span>
        </div>
      </div>

      {/* 6 Compact Gate 0–5 Badges */}
      <div className="mt-2 grid grid-cols-6 gap-1">
        {audit.gates.map((g) => (
          <div
            key={g.gate}
            title={`Gate ${g.gate} (${g.name}): ${g.status} — ${g.reason}`}
            className={`flex flex-col items-center border bg-[var(--bg-surface)] px-1 py-1 text-center ${gatePillClass(g.status)}`}
          >
            <span className="text-[8.5px] text-[var(--text-muted)]">G{g.gate}</span>
            <span className="mt-0.5 text-[8.5px] font-semibold leading-none">{g.status}</span>
          </div>
        ))}
      </div>

      {/* Geometry or Active Veto Reason */}
      <div className="mt-2 space-y-1 border-t border-[var(--border-hairline)]/70 pt-2 text-[10px]">
        <div className="flex items-center justify-between gap-2 text-[var(--text-secondary)]">
          <span>
            LAST <span className="text-[var(--text-primary)]">{formatCryptoPrice(audit.currentPrice)}</span>
          </span>
          <span>
            HURST{' '}
            <span className="text-[var(--text-primary)]">
              {audit.hurst.toFixed(3)}
            </span>
          </span>
        </div>

        {showGeometry && audit.geometry && (audit.state === 'ARMED' || audit.state === 'STRIKE') ? (
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 border border-[var(--accent-inflow)]/25 bg-[var(--bg-surface)] px-2 py-1.5 text-[9.5px]">
            <span className="text-[var(--text-muted)]">
              CE50 ENTRY <span className="text-[var(--text-primary)]">{formatCryptoPrice(audit.geometry.entry)}</span>
            </span>
            <span className="text-[var(--text-muted)]">
              STOP <span className="text-[var(--accent-outflow)]">{formatCryptoPrice(audit.geometry.stopLoss)}</span>
            </span>
            <span className="text-[var(--text-muted)]">
              TP1 POC <span className="text-[var(--accent-inflow)]">{formatCryptoPrice(audit.geometry.tp1Poc)}</span>
            </span>
            <span className="text-[var(--text-muted)]">
              NET R:R <span className="text-[var(--accent-macro)]">{audit.geometry.netRR.toFixed(2)}R</span>
            </span>
          </div>
        ) : (
          <div className="border border-[var(--accent-outflow)]/25 bg-[var(--bg-surface)] px-2 py-1.5 text-[9.5px] leading-snug text-[var(--accent-outflow)]">
            {audit.vetoReason
              ? audit.vetoReason
              : audit.vetoedByGate !== null
                ? `Active veto at Gate ${audit.vetoedByGate}`
                : 'Awaiting multi-gate confluence.'}
          </div>
        )}
      </div>

      {/* 1-Click Load on Inferno Desk Action */}
      {onLoadOnDesk && (
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            data-testid={`load-audit-${audit.symbol}`}
            onClick={() => onLoadOnDesk(audit.symbol, audit.interval)}
            className="inline-flex cursor-pointer items-center gap-1 border border-[var(--accent-macro)]/45 bg-[var(--bg-surface)] px-2 py-1 font-mono text-[9.5px] text-[var(--accent-macro)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <span>Load on Inferno Desk</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
};

const CraneRadarInlineTable: React.FC<{
  radar: CraneRadarTableData;
  onLoadOnDesk?: (symbol: string, interval?: InfernoInterval) => void;
}> = ({ radar, onLoadOnDesk }) => {
  return (
    <div
      data-testid="tutor-crane-radar-table"
      className="my-2 border border-[var(--border-hairline)] bg-[var(--bg-app)] p-2 font-mono text-[10px] tabular-nums"
    >
      <div className="mb-1.5 flex items-center justify-between border-b border-[var(--border-hairline)] pb-1.5 text-[9.5px]">
        <span className="font-semibold tracking-[0.06em] text-[var(--accent-macro)]">
          CRANE RADAR · {radar.interval}/{radar.htfInterval}
        </span>
        <span className="text-[var(--text-muted)]">{radar.scannedCount} PAIRS RANKED</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[8.5px] tracking-[0.05em] text-[var(--text-muted)]">
              <th className="py-1 pr-1.5 font-normal">#</th>
              <th className="py-1 pr-2 font-normal">SYMBOL</th>
              <th className="py-1 pr-2 font-normal">STATE</th>
              <th className="py-1 pr-2 text-right font-normal">SCORE</th>
              <th className="py-1 pr-2 text-right font-normal">H_t</th>
              <th className="py-1 font-normal">NOTE</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]/50">
            {radar.rows.map((row) => (
              <tr
                key={`${row.symbol}-${row.interval}`}
                data-testid={`radar-row-${row.symbol}`}
                onClick={() => onLoadOnDesk?.(row.symbol, row.interval)}
                title={`Click to load ${row.symbol} ${row.interval} on Inferno Desk`}
                className="cursor-pointer transition-colors hover:bg-[var(--bg-elevated)]"
              >
                <td className="py-1.5 pr-1.5 text-[var(--text-muted)]">{row.rank}</td>
                <td className="py-1.5 pr-2 font-medium text-[var(--text-primary)]">
                  {row.symbol.replace('USDT', '')}
                </td>
                <td className="py-1.5 pr-2">
                  <span
                    className={`inline-block border px-1 py-px text-[8.5px] font-semibold ${craneStateBadgeClass(row.state)}`}
                  >
                    {row.state}
                  </span>
                </td>
                <td className="py-1.5 pr-2 text-right text-[var(--accent-macro)]">{row.craneScore}</td>
                <td className="py-1.5 pr-2 text-right text-[var(--text-secondary)]">{row.hurst.toFixed(2)}</td>
                <td className="max-w-[118px] truncate py-1.5 text-[9px] text-[var(--text-muted)]">
                  {row.vetoOrTriggerNote}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-1.5 border-t border-[var(--border-hairline)]/60 pt-1 text-[9px] text-[var(--text-muted)]">
        Click any row to load pair onto Inferno Desk immediately.
      </div>
    </div>
  );
};

export const SocraticTutorDrawer: React.FC<SocraticTutorDrawerProps> = ({
  open,
  docked = false,
  onClose,
  telemetry,
  tutorModel,
  messages,
  onMessagesChange,
  engineMode,
  onEngineModeChange,
  serverConfigured,
  onExecuteChartTools,
  onLoadSymbolOnDesk,
}) => {
  const [draft, setDraft] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  // Mirror incoming canonical live telemetry snapshot, settings, and tool executor into refs on EVERY render
  // so async sends and quick-action chips never capture a stale initial closure.
  const telemetryRef = useRef<TutorTelemetryContext>(telemetry);
  telemetryRef.current = telemetry;

  const tutorModelRef = useRef<string>(tutorModel);
  tutorModelRef.current = tutorModel;

  const engineModeRef = useRef<'GEMINI' | 'OFFLINE'>(engineMode);
  engineModeRef.current = engineMode;

  const messagesRef = useRef<TutorChatMessage[]>(messages);
  messagesRef.current = messages;

  const onExecuteChartToolsRef = useRef(onExecuteChartTools);
  onExecuteChartToolsRef.current = onExecuteChartTools;

  // Auto-scroll to latest message
  useEffect(() => {
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading, open]);

  // Escape key closes drawer cleanly
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const runOfflinePrompt = async (promptText: string, appendUser: boolean) => {
    const now = Date.now();
    const liveSnapshot = telemetryRef.current;

    if (appendUser) {
      onMessagesChange((prev) => [
        ...prev,
        {
          id: `usr-${now}`,
          role: 'user',
          text: promptText,
          timestamp: now,
        },
      ]);
    }

    setErrorBanner(null);
    setLastFailedPrompt(null);

    const craneCommands = parseOfflineCraneCommands(promptText);
    const chartCommands = craneCommands.length === 0 ? parseOfflineChartCommands(promptText) : [];
    const localCommands = craneCommands.length > 0 ? craneCommands : chartCommands;

    let reply: string;
    let executedTools: string[] | undefined;
    let richAttachments: TutorRichAttachment[] | undefined;

    if (localCommands.length > 0 && onExecuteChartToolsRef.current) {
      const isRadar = localCommands.some((c) => c.name === 'scan_crane_radar');
      const isAudit = localCommands.some((c) => c.name === 'run_crane_strike_audit');
      if (isRadar || isAudit) {
        setLoading(true);
        setLoadingLabel(
          isRadar
            ? 'Scanning 10 institutional USDT pairs via Crane Strike...'
            : 'Running deterministic Crane Strike 6-gate audit...'
        );
      }
      try {
        const executed = await onExecuteChartToolsRef.current(localCommands);
        executedTools = localCommands.map((c) => c.name);
        richAttachments = executed.richAttachments;

        const auditAtt = richAttachments?.find((a) => a.kind === 'crane_audit');
        const radarAtt = richAttachments?.find((a) => a.kind === 'crane_radar');
        if (radarAtt && radarAtt.kind === 'crane_radar') {
          reply = generateOfflineCraneSocraticReply({ radar: radarAtt.radar });
        } else if (auditAtt && auditAtt.kind === 'crane_audit') {
          reply = generateOfflineCraneSocraticReply({ audit: auditAtt.audit });
        } else {
          reply = generateOfflineToolSocraticReply(executed.summaries, liveSnapshot);
        }
      } catch (err: unknown) {
        reply = `Offline quant tool failed: ${err instanceof Error ? err.message : 'Unable to fetch Binance spot klines.'} Which active pair do you want to audit next?`;
      } finally {
        setLoading(false);
        setLoadingLabel(null);
      }
    } else {
      reply = generateOfflineSocraticReply(promptText, liveSnapshot);
    }

    onMessagesChange((prev) => [
      ...prev,
      {
        id: `mnt-${Date.now()}`,
        role: 'mentor',
        text: reply,
        engine: 'OFFLINE',
        executedTools,
        richAttachments,
        timestamp: Date.now(),
      },
    ]);
  };

  const handleSend = async (rawPrompt: string) => {
    const promptText = rawPrompt.trim();
    if (!promptText || loading) return;

    const liveSnapshot = telemetryRef.current;
    const activeModel = tutorModelRef.current;
    const activeMode = engineModeRef.current;

    setDraft('');
    setErrorBanner(null);
    setLastFailedPrompt(null);

    if (activeMode === 'OFFLINE') {
      await runOfflinePrompt(promptText, true);
      return;
    }

    const now = Date.now();
    const userMsg: TutorChatMessage = {
      id: `usr-${now}`,
      role: 'user',
      text: promptText,
      timestamp: now,
    };
    const priorHistory = messagesRef.current.map((m) => ({ role: m.role, text: m.text }));
    onMessagesChange((prev) => [...prev, userMsg]);
    setLoading(true);
    setLoadingLabel(`Auditing telemetry & quant tools via ${activeModel}...`);

    try {
      const res = await requestGeminiTutorReply({
        prompt: promptText,
        model: activeModel,
        telemetry: liveSnapshot,
        history: priorHistory,
        onExecuteToolCalls: onExecuteChartToolsRef.current,
      });
      onMessagesChange((prev) => [
        ...prev,
        {
          id: `mnt-${Date.now()}`,
          role: 'mentor',
          text: res.reply,
          engine: 'GEMINI',
          model: res.model,
          executedTools: res.executedTools.length > 0 ? res.executedTools : undefined,
          richAttachments: res.richAttachments,
          timestamp: Date.now(),
        },
      ]);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Gemini tutor request failed.';
      setErrorBanner(msg);
      setLastFailedPrompt(promptText);
    } finally {
      setLoading(false);
      setLoadingLabel(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSend(draft);
  };

  if (docked && !open) {
    return null;
  }

  // Header reads strictly from the exact same canonical telemetry object mirrored in telemetryRef
  const isSynced = isTutorTelemetrySynced(telemetry);
  const hurstLabel =
    telemetry.hurstAsset !== null ? `H ${telemetry.hurstAsset.toFixed(3)}` : 'H --';
  const verdictLabel =
    telemetry.craneScore !== null
      ? `${telemetry.craneState} ${telemetry.craneScore}`
      : telemetry.vetoedByGate !== null
        ? `VETO G${telemetry.vetoedByGate}`
        : telemetry.verdict === 'EXECUTION DESK NOT OPENED YET'
          ? 'DESK IDLE'
          : telemetry.verdict;
  const overrideCount = telemetry.recentFills.filter(
    (f) => f.executionClass === 'DISCRETIONARY_OVERRIDE'
  ).length;

  const containerClassName = docked
    ? 'fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--bg-subtle)] md:static md:inset-auto md:z-auto md:h-full md:min-h-[460px] md:shrink-0 md:border-t md:border-[var(--border-hairline)] lg:w-[380px] lg:max-w-[34vw] lg:border-t-0 lg:border-l'
    : `fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--bg-subtle)] shadow-2xl transition-transform duration-200 ease-out md:top-[56px] md:right-0 md:bottom-0 md:left-auto md:z-40 md:h-auto md:w-[400px] md:max-w-[92vw] md:border-l md:border-[var(--border-hairline)] ${
        open ? 'translate-x-0 visible' : 'pointer-events-none invisible translate-x-full'
      }`;

  return (
    <aside
      aria-label="Jane Street Socratic Quantitative Tutor"
      aria-hidden={!open}
      data-testid="socratic-tutor-drawer"
      data-docked={docked ? 'true' : 'false'}
      className={containerClassName}
    >
      {/* Drawer Header */}
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-[11px] font-semibold tracking-[0.12em] text-[var(--accent-macro)]">
              SOCRATIC DESK MENTOR
            </h2>
            <span className="truncate font-mono text-[9.5px] text-[var(--text-muted)]">
              {engineMode === 'GEMINI' ? tutorModel : 'OFFLINE QUANT'}
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]">
            Crane Strike Audits · Multi-Asset Radar · Chart Tools
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onMessagesChange([]);
                setErrorBanner(null);
                setLastFailedPrompt(null);
              }}
              title="Clear dialogue"
              aria-label="Clear dialogue"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] md:h-7 md:w-7"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Socratic Tutor Drawer"
            data-testid="close-tutor-drawer"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] md:h-7 md:w-7"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Engine Switcher + Live Injected Telemetry Strip */}
      <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2">
        <div className="flex items-center justify-between gap-2">
          <div
            className="inline-flex shrink-0 border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5"
            role="group"
            aria-label="Tutor inference engine"
          >
            <button
              type="button"
              onClick={() => {
                onEngineModeChange('GEMINI', true);
                setErrorBanner(null);
              }}
              aria-pressed={engineMode === 'GEMINI'}
              data-testid="tutor-mode-gemini"
              className={`cursor-pointer whitespace-nowrap px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors ${
                engineMode === 'GEMINI'
                  ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              GEMINI
            </button>
            <button
              type="button"
              onClick={() => {
                onEngineModeChange('OFFLINE', true);
                setErrorBanner(null);
              }}
              aria-pressed={engineMode === 'OFFLINE'}
              data-testid="tutor-mode-offline"
              className={`cursor-pointer whitespace-nowrap px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors ${
                engineMode === 'OFFLINE'
                  ? 'bg-[var(--bg-elevated)] font-medium text-[var(--accent-macro)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              OFFLINE
            </button>
          </div>

          <span
            className="min-w-0 truncate font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]"
            data-testid="tutor-telemetry-pulse"
          >
            {telemetry.activeLens === 'inferno-desk' || isSynced
              ? `${telemetry.symbol} ${telemetry.interval}${telemetry.htfInterval ? `/${telemetry.htfInterval}` : ''} · ${hurstLabel} · ${verdictLabel}`
              : `${telemetry.activeLens === 'crypto-flow' ? 'CRYPTO FLOW' : 'GLOBAL FLOW'} · ${telemetry.macroRegime.split('·')[0].trim()}`}
          </span>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]">
          <span
            className="inline-flex items-center gap-1"
            data-testid="tutor-sync-indicator"
            title={
              isSynced
                ? `Payload synced (${telemetry.candleCount} candles, 6/6 gates)`
                : telemetry.executionDeskStatus
            }
          >
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                isSynced ? 'bg-[var(--accent-inflow)]' : 'bg-[var(--accent-outflow)]'
              }`}
              aria-hidden="true"
            />
            <span className={isSynced ? 'text-[var(--accent-inflow)]' : 'text-[var(--accent-outflow)]'}>
              {isSynced ? 'SYNCED' : 'UNSYNCED'}
            </span>
          </span>
          <span>
            REGIME <span className="text-[var(--accent-macro)]">{telemetry.macroRegime.split('·')[0].trim()}</span>
          </span>
          {telemetry.cryptoFearGreed && (
            <span>
              F&amp;G <span className="text-[var(--text-primary)]">{telemetry.cryptoFearGreed.value}</span>
            </span>
          )}
          <span>
            FILLS <span className="text-[var(--text-primary)]">{telemetry.recentFills.length}</span>
          </span>
          {overrideCount > 0 && (
            <span className="text-[var(--accent-outflow)]">OVERRIDES {overrideCount}</span>
          )}
          {serverConfigured === false && engineMode === 'OFFLINE' && (
            <span className="text-[var(--text-muted)]/80">· Offline Quant active</span>
          )}
        </div>
      </div>

      {/* Scrollable Dialogue Area */}
      <div
        className="min-w-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden px-4 py-3.5 break-words"
        data-testid="tutor-message-list"
      >
        {messages.length === 0 ? (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 break-words">
            <div className="font-mono text-[10px] tracking-[0.08em] text-[var(--accent-macro)]">
              DESK INTERROGATION, CRANE AUDITS &amp; CHART MARKING
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--text-secondary)]">
              Every prompt injects live Gate 0 macro flow, Fear &amp; Greed sentiment, Hurst{' '}
              <span className="font-mono text-[var(--text-primary)]">H_t</span>, OB/VP/Gann telemetry, and
              FIFO fills. Run deterministic Crane Strike audits on any Binance USDT pair, scan the
              10-asset crypto radar, or snap trendlines, S/R, POC/VA, and OBs onto the canvas.
            </p>
            <p className="mt-2 font-mono text-[10.5px] text-[var(--text-muted)]">
              Select a quick-action below or ask &ldquo;Audit SOLUSDT 1h&rdquo;.
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              data-testid={`tutor-msg-${m.role}`}
              className={`min-w-0 border px-3 py-2.5 text-[12px] leading-relaxed break-words ${
                m.role === 'user'
                  ? 'ml-4 border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'mr-0 border-[var(--border-hairline)] border-l-2 border-l-[var(--accent-macro)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
              }`}
            >
              <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[9.5px] tracking-[0.06em] text-[var(--text-muted)]">
                <span className={m.role === 'mentor' ? 'text-[var(--accent-macro)]' : 'text-[var(--text-secondary)]'}>
                  {m.role === 'mentor' ? 'MENTOR' : 'TRADER'}
                </span>
                <span>
                  {m.role === 'mentor'
                    ? m.engine === 'GEMINI'
                      ? m.model || tutorModel
                      : 'OFFLINE QUANT'
                    : new Date(m.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                </span>
              </div>
              {m.executedTools && m.executedTools.length > 0 && (
                <div
                  data-testid="tutor-tool-badge"
                  className="mb-1.5 inline-flex flex-wrap items-center gap-1 border border-[var(--accent-macro)]/35 bg-[var(--bg-app)] px-1.5 py-0.5 font-mono text-[9px] tracking-[0.04em] text-[var(--accent-macro)]"
                >
                  <span>TOOLS:</span>
                  <span className="text-[var(--text-primary)]">
                    {m.executedTools.map((t) => TOOL_DISPLAY_LABELS[t] ?? t).join(' · ')}
                  </span>
                </div>
              )}

              {/* Rich Inline Crane Audit Cards & Multi-Asset Radar Tables */}
              {m.richAttachments &&
                m.richAttachments.map((att, idx) =>
                  att.kind === 'crane_audit' ? (
                    <CraneAuditInlineCard
                      key={`audit-${idx}-${att.audit.symbol}`}
                      audit={att.audit}
                      onLoadOnDesk={onLoadSymbolOnDesk}
                    />
                  ) : (
                    <CraneRadarInlineTable
                      key={`radar-${idx}-${att.radar.interval}`}
                      radar={att.radar}
                      onLoadOnDesk={onLoadSymbolOnDesk}
                    />
                  )
                )}

              <div className="whitespace-pre-wrap break-words">{m.text}</div>
            </div>
          ))
        )}

        {loading && (
          <div className="mr-0 border border-[var(--border-hairline)] border-l-2 border-l-[var(--accent-macro)] bg-[var(--bg-surface)] px-3 py-2.5 font-mono text-[10.5px] text-[var(--text-muted)] break-words">
            {loadingLabel ?? `Auditing telemetry & quant tools via ${tutorModel}...`}
          </div>
        )}

        {errorBanner && (
          <div
            role="alert"
            data-testid="tutor-error-banner"
            className="border border-[var(--accent-outflow)]/40 bg-[var(--bg-surface)] p-3 text-[11px] text-[var(--text-primary)] break-words"
          >
            <div className="text-[var(--accent-outflow)] break-words">{errorBanner}</div>
            {lastFailedPrompt && (
              <button
                type="button"
                data-testid="tutor-run-offline-fallback"
                onClick={() => {
                  onEngineModeChange('OFFLINE', true);
                  void runOfflinePrompt(lastFailedPrompt, false);
                }}
                className="mt-2 cursor-pointer border border-[var(--accent-macro)]/50 bg-[var(--bg-app)] px-2.5 py-1 font-mono text-[10px] text-[var(--accent-macro)] transition-colors hover:bg-[var(--bg-elevated)]"
              >
                Run Offline Quant Audit Instead
              </button>
            )}
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* Bottom Quick-Action Chips + Sticky Composer */}
      <div className="min-w-0 shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:py-3">
        <div
          className="mb-2.5 flex max-w-full flex-nowrap gap-1.5 overflow-x-auto no-scrollbar md:flex-wrap md:overflow-visible"
          data-testid="tutor-starter-chips"
        >
          {STARTER_CHIPS.map((chip) => {
            const isCraneAction = chip === 'Run Crane Audit' || chip === 'Scan Crypto Radar';
            return (
              <button
                key={chip}
                type="button"
                disabled={loading}
                onClick={() => void handleSend(chip)}
                data-testid={`tutor-chip-${chip.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`}
                className={`shrink-0 cursor-pointer whitespace-nowrap border bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[10px] transition-colors disabled:opacity-50 md:max-w-full md:px-2 md:py-1 md:whitespace-normal md:break-words ${
                  isCraneAction
                    ? 'border-[var(--accent-macro)]/45 text-[var(--accent-macro)] hover:border-[var(--accent-macro)] hover:text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--accent-macro)]/50 hover:text-[var(--text-primary)]'
                }`}
              >
                {chip}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Run Crane Audit, Scan Radar, or mark levels..."
            data-testid="tutor-prompt-input"
            disabled={loading}
            className="min-h-[40px] min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/75 focus:border-[var(--accent-macro)] focus:outline-none md:min-h-0"
          />
          <button
            type="submit"
            disabled={loading || draft.trim().length === 0}
            aria-label="Send prompt to Socratic mentor"
            data-testid="tutor-send-btn"
            className="inline-flex h-[40px] w-[40px] shrink-0 cursor-pointer items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] disabled:cursor-not-allowed disabled:opacity-40 md:h-[32px] md:w-[32px]"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>
    </aside>
  );
};
