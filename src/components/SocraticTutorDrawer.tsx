import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  RotateCcw,
  X,
} from 'lucide-react';
import { parseOfflineChartCommands } from '../quant/chartAnnotations';
import {
  generateOfflineCraneSocraticReply,
  parseOfflineCraneCommands,
  type CraneAuditCardData,
  type CraneRadarTableData,
} from '../quant/craneAuditRunner';
import {
  toolNameToSpotlightLayer,
  type CanvasSpotlightLayer,
} from '../quant/spotlight';
import type { GateStatus, InfernoInterval } from '../quant/types';
import { MorphIconToggle } from './MorphIconToggle';
import { formatCryptoPrice } from '../services/cryptoUniverse';
import {
  buildMemoryTraceEntry,
  buildTelemetryTraceEntry,
  generateOfflineLedgerReportSocraticReply,
  generateOfflineSocraticReply,
  generateOfflineToolSocraticReply,
  isRecoverableServerTutorError,
  isTutorTelemetrySynced,
  parseOfflineGravityCommand,
  parseOfflineLedgerReportCommand,
  requestGeminiTutorReply,
  sanitizeApiKeyFromText,
  verifyMentorClaims,
  type MentorClaimAudit,
  type TutorChatMessage,
  type TutorRichAttachment,
  type TutorTelemetryContext,
  type TutorToolCallItem,
  type TutorToolExecutionBundle,
  type TutorTraceEntry,
  type TutorTransportMode,
  type TutorUsageSummary,
} from '../services/socraticTutorService';
import type { LedgerReportData } from '../services/paperJournal';
import type {
  TradeMemoryContext,
  TradeMemoryQueryFilter,
} from '../services/tradeMemory';

interface SocraticTutorDrawerProps {
  open: boolean;
  docked?: boolean;
  onClose: () => void;
  telemetry: TutorTelemetryContext;
  tradeMemory?: TradeMemoryContext | null;
  onQueryTradeMemory?: (filter?: TradeMemoryQueryFilter) => TradeMemoryContext;
  onSaveDeskLesson?: (args: {
    rule?: string;
    tradeId?: string;
    postMortem?: string;
  }) => Record<string, unknown>;
  tutorModel: string;
  messages: TutorChatMessage[];
  onMessagesChange: React.Dispatch<React.SetStateAction<TutorChatMessage[]>>;
  engineMode: 'GEMINI' | 'OFFLINE';
  onEngineModeChange: (mode: 'GEMINI' | 'OFFLINE', userInitiated?: boolean) => void;
  serverConfigured: boolean | null;
  hasByokKey?: boolean;
  onOpenByokSettings?: () => void;
  onExecuteChartTools?: (
    calls: TutorToolCallItem[]
  ) => Promise<TutorToolExecutionBundle> | TutorToolExecutionBundle;
  onLoadSymbolOnDesk?: (symbol: string, interval?: InfernoInterval) => void;
  onSpotlightChange?: (layer: CanvasSpotlightLayer) => void;
}

const STARTER_CHIPS = [
  'Run Crane Audit',
  'Scan Crypto Radar',
  'Chart Ledger Edge',
  'Reflect & Update Rules',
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
  inspect_derivatives_gravity: 'Derivatives Gravity',
  render_ledger_report: 'Ledger Report',
  query_trade_memory: 'Trade Memory',
  save_desk_lesson: 'Desk Lesson',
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
                title={`Click to load ${row.symbol} ${row.interval} on Inferno Desk — ${row.vetoOrTriggerNote}`}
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
                <td
                  title={row.vetoOrTriggerNote}
                  data-testid={`radar-veto-${row.symbol}`}
                  className="whitespace-nowrap py-1.5 text-[9px] text-[var(--text-secondary)]"
                >
                  {row.vetoCode || row.vetoOrTriggerNote}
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

const LedgerAttributionInlineCard: React.FC<{
  report: LedgerReportData;
}> = ({ report }) => {
  const metricVal = (b: LedgerReportData['buckets'][number]): number => {
    if (report.metric === 'WIN_RATE') return b.winRatePct - 50;
    if (report.metric === 'NET_PNL_USD') return b.netPnlUsd;
    return b.netR;
  };

  const maxAbs = Math.max(...report.buckets.map((b) => Math.abs(metricVal(b))), 0.25);

  const fmtPrimary = (b: LedgerReportData['buckets'][number]): string => {
    if (report.metric === 'WIN_RATE') return `${b.winRatePct.toFixed(0)}% WR`;
    if (report.metric === 'NET_PNL_USD') {
      const sign = b.netPnlUsd >= 0 ? '+' : '-';
      return `${sign}$${Math.abs(b.netPnlUsd).toFixed(0)}`;
    }
    return `${b.netR >= 0 ? '+' : ''}${b.netR.toFixed(2)}R`;
  };

  return (
    <div
      data-testid="tutor-ledger-report-card"
      className="my-2 border border-[var(--border-hairline)] bg-[var(--bg-app)] p-2.5 font-mono text-[10px] tabular-nums"
    >
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-1.5 text-[9.5px]">
        <span className="font-semibold tracking-[0.06em] text-[var(--accent-macro)]">
          LEDGER ATTRIBUTION · {report.groupBy.replace('_', ' ')}
        </span>
        <span className="text-[var(--text-muted)]">
          {report.totalTrades} {report.totalTrades === 1 ? 'TRADE' : 'TRADES'} ·{' '}
          <span
            className={
              report.totalNetR >= 0
                ? 'text-[var(--accent-inflow)]'
                : 'text-[var(--accent-outflow)]'
            }
          >
            {report.totalNetR >= 0 ? '+' : ''}
            {report.totalNetR.toFixed(2)}R
          </span>
        </span>
      </div>

      {report.buckets.length === 0 ? (
        <div className="py-2 text-[9.5px] text-[var(--text-muted)]">
          No closed FIFO trades yet. Execute and close a trade to plot attribution bars.
        </div>
      ) : (
        <div className="space-y-2">
          {report.buckets.map((b) => {
            const v = metricVal(b);
            const isPos = v >= 0;
            const halfWidthPct = Math.min(48, Math.max(4, (Math.abs(v) / maxAbs) * 48));
            return (
              <div key={b.key} data-testid={`ledger-chart-bucket-${b.key}`} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[9.5px]">
                  <span className="min-w-0 truncate text-[var(--text-primary)]">{b.label}</span>
                  <span className="shrink-0 space-x-1.5 text-[9px]">
                    <span
                      className={
                        isPos
                          ? 'font-semibold text-[var(--accent-inflow)]'
                          : 'font-semibold text-[var(--accent-outflow)]'
                      }
                    >
                      {fmtPrimary(b)}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      {b.winRatePct.toFixed(0)}% WR
                    </span>
                    <span className="text-[var(--text-muted)]">n={b.trades}</span>
                  </span>
                </div>

                {/* Diverging horizontal SVG bar centered on 0 (emerald right / coral left) */}
                <svg
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  className="block h-[6px] w-full bg-[var(--bg-surface)]"
                  aria-hidden="true"
                >
                  <line
                    x1="50"
                    y1="0"
                    x2="50"
                    y2="6"
                    stroke="var(--border-strong)"
                    strokeWidth="0.8"
                  />
                  {isPos ? (
                    <rect
                      x="50"
                      y="1"
                      width={halfWidthPct.toFixed(1)}
                      height="4"
                      fill="var(--accent-inflow)"
                    />
                  ) : (
                    <rect
                      x={(50 - halfWidthPct).toFixed(1)}
                      y="1"
                      width={halfWidthPct.toFixed(1)}
                      height="4"
                      fill="var(--accent-outflow)"
                    />
                  )}
                </svg>
              </div>
            );
          })}
        </div>
      )}

      {report.topEdge && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)]/70 pt-1.5 text-[9px]">
          <span className="text-[var(--text-muted)]">
            TOP EDGE:{' '}
            <span className="font-semibold text-[var(--accent-inflow)]">
              {report.topEdge.label} ({report.topEdge.netR >= 0 ? '+' : ''}
              {report.topEdge.netR.toFixed(2)}R)
            </span>
          </span>
          {report.biggestLeak && (
            <span className="text-[var(--text-muted)]">
              BIGGEST LEAK:{' '}
              <span className="font-semibold text-[var(--accent-outflow)]">
                {report.biggestLeak.label} ({report.biggestLeak.netR >= 0 ? '+' : ''}
                {report.biggestLeak.netR.toFixed(2)}R)
              </span>
            </span>
          )}
        </div>
      )}
    </div>
  );
};

const TutorTraceBlock: React.FC<{
  trace: TutorTraceEntry[];
  transportMode?: TutorTransportMode;
  stepCount?: number;
  toolCount: number;
  memoryHits: number;
  totalDurationMs?: number;
  claimAudit?: MentorClaimAudit;
  usage?: TutorUsageSummary;
  forceExpanded?: boolean;
  forceToggleVersion?: number;
}> = ({
  trace,
  transportMode,
  stepCount,
  toolCount,
  memoryHits,
  totalDurationMs,
  claimAudit,
  usage,
  forceExpanded = false,
  forceToggleVersion = 0,
}) => {
  const [expanded, setExpanded] = useState<boolean>(forceExpanded);
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    if (forceToggleVersion > 0) {
      setExpanded(forceExpanded);
    }
  }, [forceExpanded, forceToggleVersion]);

  const steps = Math.max(1, stepCount ?? 1);
  const totalMs = typeof totalDurationMs === 'number' && Number.isFinite(totalDurationMs) ? totalDurationMs : 0;
  const totalTokens =
    usage && Number.isFinite(usage.totalTokenCount) && usage.totalTokenCount > 0
      ? usage.totalTokenCount
      : usage
        ? usage.promptTokens + usage.outputTokens
        : null;
  const verified = claimAudit ? claimAudit.verified : true;
  const transportTag =
    transportMode === 'DIRECT_BYOK'
      ? 'DIRECT BYOK'
      : transportMode === 'SERVER_PROXY'
        ? 'SERVER PROXY'
        : null;

  const handleCopyTrace = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const payload = JSON.stringify(
      {
        transportMode: transportMode ?? 'OFFLINE',
        steps,
        toolCount,
        memoryHits,
        totalDurationMs: totalMs,
        usage: usage ?? null,
        claimAudit: claimAudit ?? null,
        trace,
      },
      null,
      2
    );
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(payload);
      } else {
        const ta = document.createElement('textarea');
        ta.value = payload;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures cleanly
    }
  };

  return (
    <div className="mb-2" data-testid="tutor-trace-block">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        data-testid="tutor-trace-toggle"
        className="num-tabular flex w-full cursor-pointer flex-wrap items-center justify-between gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1 text-left font-mono text-[11px] leading-tight text-[var(--text-primary)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:border-[var(--accent-macro)]"
      >
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1 break-words">
          <MorphIconToggle
            active={expanded}
            sizeClassName="h-3 w-3 text-[var(--accent-macro)]"
            primary={<ChevronRight className="h-3 w-3" strokeWidth={1.75} />}
            secondary={<ChevronDown className="h-3 w-3" strokeWidth={1.75} />}
          />
          <span className="font-semibold">TRACE</span>
          <span>
            · {steps} {steps === 1 ? 'step' : 'steps'} · {toolCount}{' '}
            {toolCount === 1 ? 'tool' : 'tools'} · {totalMs}ms ·
          </span>
          <span
            className={
              verified
                ? 'inline-flex items-center gap-0.5 font-semibold text-[var(--accent-inflow)]'
                : 'inline-flex items-center gap-0.5 font-semibold text-[var(--accent-macro)]'
            }
          >
            {verified ? (
              <>
                <Check className="h-3 w-3 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                <span>VERIFIED</span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>CHECK</span>
              </>
            )}
          </span>
        </span>
        {totalTokens !== null && totalTokens > 0 && (
          <span
            data-testid="tutor-trace-tokens"
            className="shrink-0 text-[10px] text-[var(--text-muted)]"
            title={
              usage
                ? `Prompt: ${usage.promptTokenCount}, Output: ${usage.candidatesTokenCount}, Thoughts: ${usage.thoughtsTokenCount}, Total: ${usage.totalTokenCount}`
                : undefined
            }
          >
            {totalTokens.toLocaleString()} tok
          </span>
        )}
      </button>

      {expanded && (
        <div
          data-testid="tutor-trace-panel"
          className="num-tabular mt-1.5 max-h-[240px] overflow-y-auto rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2 font-mono text-[11px] leading-snug text-[var(--text-secondary)]"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-[var(--border-hairline)]/70 pb-1 text-[9.5px] text-[var(--text-muted)]">
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span>REASONING SCRATCHPAD</span>
              {transportTag && (
                <span
                  data-testid="tutor-trace-transport"
                  className={`rounded-[var(--radius-chip)] border px-1 py-px text-[8.5px] font-semibold tracking-[0.04em] ${
                    transportMode === 'DIRECT_BYOK'
                      ? 'border-[var(--accent-inflow)]/45 bg-[var(--accent-inflow)]/10 text-[var(--accent-inflow)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)]'
                  }`}
                >
                  {transportTag}
                </span>
              )}
              {usage && usage.totalTokenCount > 0 && (
                <span className="text-[var(--text-muted)]">
                  {usage.promptTokenCount}in/{usage.candidatesTokenCount}out
                  {usage.thoughtsTokenCount > 0 ? `/${usage.thoughtsTokenCount}thk` : ''}
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={(e) => void handleCopyTrace(e)}
              data-testid="tutor-copy-trace"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[var(--radius-chip)] border border-[var(--border-hairline)] bg-[var(--bg-app)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-primary)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:border-[var(--accent-macro)]"
            >
              <MorphIconToggle
                active={copied}
                sizeClassName="h-2.5 w-2.5"
                primary={<Copy className="h-2.5 w-2.5" strokeWidth={1.75} />}
                secondary={<Check className="h-2.5 w-2.5 text-[var(--accent-inflow)]" strokeWidth={2} />}
              />
              <span className={copied ? 'text-[var(--accent-inflow)]' : ''}>
                {copied ? 'Copied' : 'Copy Trace'}
              </span>
            </button>
          </div>

          <div className="space-y-1.5">
            {trace.map((row, idx) => {
              const prefix =
                row.kind === 'telemetry'
                  ? '[TELEMETRY]'
                  : row.kind === 'memory'
                    ? '[MEMORY]'
                    : row.kind === 'llm'
                      ? `[LLM${typeof row.durationMs === 'number' ? ` · ${row.durationMs}ms` : ''}]`
                      : row.kind === 'offline'
                        ? `[OFFLINE${typeof row.durationMs === 'number' ? ` · ${row.durationMs}ms` : ''}]`
                        : row.kind === 'loop_guard'
                          ? `[LOOP GUARD · ${row.toolName ?? 'tool'}]`
                          : row.kind === 'claim_check'
                            ? `[CLAIM CHECK · ${row.status ?? 'VERIFIED'}]`
                            : `[STEP ${row.step ?? 1} · ${row.toolName ?? 'tool'}${row.symbol ? ` · ${row.symbol}` : ''}${typeof row.durationMs === 'number' ? ` · ${row.durationMs}ms` : ''}]`;

              const prefixColor =
                row.kind === 'claim_check'
                  ? row.status === 'CHECK'
                    ? 'text-[var(--accent-macro)]'
                    : 'text-[var(--accent-inflow)]'
                  : row.kind === 'telemetry'
                    ? 'text-[var(--accent-inflow)]'
                    : row.kind === 'loop_guard' || row.kind === 'memory'
                      ? 'text-[var(--accent-macro)]'
                      : row.status === 'ERROR'
                        ? 'text-[var(--accent-outflow)]'
                        : 'text-[var(--text-primary)]';

              return (
                <div
                  key={`${row.kind}-${idx}`}
                  className="border-b border-[var(--border-hairline)]/40 pb-1 last:border-b-0 last:pb-0"
                >
                  <div className="break-words">
                    <span className={`font-semibold ${prefixColor}`}>{prefix}</span>{' '}
                    <span className="text-[var(--text-secondary)]">{row.label}</span>
                  </div>
                  {(row.args && Object.keys(row.args).length > 0) || row.output ? (
                    <details className="mt-0.5 text-[9.5px] text-[var(--text-muted)]">
                      <summary className="cursor-pointer select-none hover:text-[var(--text-primary)]">
                        JSON payload
                      </summary>
                      <pre className="mt-1 max-h-[120px] overflow-auto border border-[var(--border-hairline)] bg-[var(--bg-app)] p-1.5 text-[9.5px] text-[var(--text-secondary)]">
                        {JSON.stringify(
                          {
                            ...(row.args && Object.keys(row.args).length > 0 ? { args: row.args } : {}),
                            ...(row.output ? { output: row.output } : {}),
                          },
                          null,
                          2
                        )}
                      </pre>
                    </details>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export const SocraticTutorDrawer: React.FC<SocraticTutorDrawerProps> = ({
  open,
  docked = false,
  onClose,
  telemetry,
  tradeMemory,
  onQueryTradeMemory,
  onSaveDeskLesson,
  tutorModel,
  messages,
  onMessagesChange,
  engineMode,
  onEngineModeChange,
  serverConfigured,
  hasByokKey = false,
  onOpenByokSettings,
  onExecuteChartTools,
  onLoadSymbolOnDesk,
  onSpotlightChange,
}) => {
  const [draft, setDraft] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [showAllTraces, setShowAllTraces] = useState<boolean>(false);
  const [traceToggleVersion, setTraceToggleVersion] = useState<number>(0);
  const [lastFallbackModel, setLastFallbackModel] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  // Reset fallback indicator immediately whenever user switches model or engine
  useEffect(() => {
    setLastFallbackModel(null);
  }, [tutorModel, engineMode]);

  // Mirror incoming canonical live telemetry snapshot, trade memory, settings, and tool executor into refs on EVERY render
  // so async sends and quick-action chips never capture a stale initial closure.
  const telemetryRef = useRef<TutorTelemetryContext>(telemetry);
  telemetryRef.current = telemetry;

  const tradeMemoryRef = useRef<TradeMemoryContext | null | undefined>(tradeMemory);
  tradeMemoryRef.current = tradeMemory;

  const onQueryTradeMemoryRef = useRef(onQueryTradeMemory);
  onQueryTradeMemoryRef.current = onQueryTradeMemory;

  const onSaveDeskLessonRef = useRef(onSaveDeskLesson);
  onSaveDeskLessonRef.current = onSaveDeskLesson;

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
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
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

    const liveMemory = onQueryTradeMemoryRef.current
      ? onQueryTradeMemoryRef.current()
      : (tradeMemoryRef.current ?? null);
    const trace: TutorTraceEntry[] = [
      buildTelemetryTraceEntry(liveSnapshot),
      buildMemoryTraceEntry(liveMemory, liveSnapshot.openLotsCount ?? 0),
    ];
    const memoryHits = liveMemory?.nearest3.length ?? 0;

    const lower = promptText.toLowerCase();
    const isReflectCommand =
      lower.includes('reflect') ||
      lower.includes('update rules') ||
      lower.includes('desk rule') ||
      lower.includes('post-mortem') ||
      lower.includes('post mortem');

    const ledgerCommand = isReflectCommand ? null : parseOfflineLedgerReportCommand(promptText);
    const gravityCommand =
      isReflectCommand || ledgerCommand ? null : parseOfflineGravityCommand(promptText);
    const craneCommands =
      isReflectCommand || ledgerCommand || gravityCommand ? [] : parseOfflineCraneCommands(promptText);
    const chartCommands =
      !isReflectCommand && !ledgerCommand && !gravityCommand && craneCommands.length === 0
        ? parseOfflineChartCommands(promptText)
        : [];
    const localCommands = ledgerCommand
      ? [ledgerCommand]
      : gravityCommand
        ? [gravityCommand]
        : craneCommands.length > 0
          ? craneCommands
          : chartCommands;

    let reply: string;
    let executedTools: string[] | undefined;
    let richAttachments: TutorRichAttachment[] | undefined;
    let stepCount = 1;

    if (isReflectCommand) {
      const q0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const queried = onQueryTradeMemoryRef.current
        ? onQueryTradeMemoryRef.current()
        : (liveMemory ?? null);
      const q1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

      trace.push({
        kind: 'tool',
        step: 1,
        toolName: 'query_trade_memory',
        label: queried
          ? `Queried ${queried.totalClosedTrades} closed trades (${queried.nearest20Stats.sampleSize} matched, ${queried.nearest20Stats.winRatePct.toFixed(0)}% WR)`
          : 'Trade memory unavailable',
        args: {},
        output: queried
          ? {
              totalClosedTrades: queried.totalClosedTrades,
              nearest20Stats: queried.nearest20Stats,
              activeRulesCount: queried.activeRules.length,
            }
          : { ok: false },
        durationMs: Math.max(0, Math.round(q1 - q0)),
        status: 'OK',
      });

      // Synthesize a deterministic Desk Rule from historical trade patterns or live regime telemetry
      const st = queried?.nearest20Stats;
      const hurstStr = liveSnapshot.hurstAsset !== null ? liveSnapshot.hurstAsset.toFixed(3) : 'unhydrated';
      let proposedRule: string;
      if (queried && st && st.sampleSize > 0 && st.overrideLossRatePct >= 50) {
        proposedRule = `Do not override Gate vetoes when similar setups show ${st.overrideLossRatePct.toFixed(0)}% override loss rate (${st.winRatePct.toFixed(0)}% WR).`;
      } else if (
        queried &&
        queried.recentPostMortems.some((pm) => pm.lesson.toLowerCase().includes('fee-drag cliff'))
      ) {
        proposedRule = `Avoid sub-3R taker scalps on ${liveSnapshot.symbol} where spread and 5bp fees flip positive gross R negative.`;
      } else if (queried && st && st.sampleSize > 0 && st.avgNetR < 0) {
        proposedRule = `Cut size or stand down under H=${hurstStr} while matched setups average ${st.avgNetR.toFixed(2)}R across ${st.sampleSize} trades.`;
      } else {
        proposedRule = `Respect Gate 1 Hurst filter (${hurstStr}) and require >=3.0R net after fees before opening ${liveSnapshot.symbol}.`;
      }

      const s0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const saveOutput = onSaveDeskLessonRef.current
        ? onSaveDeskLessonRef.current({ rule: proposedRule })
        : { ok: false, error: 'Desk lesson saver unavailable.' };
      const s1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

      trace.push({
        kind: 'tool',
        step: 2,
        toolName: 'save_desk_lesson',
        label: `Persisted Desk Rule: "${proposedRule}"`,
        args: { rule: proposedRule },
        output: saveOutput,
        durationMs: Math.max(0, Math.round(s1 - s0)),
        status: saveOutput.ok === false ? 'ERROR' : 'OK',
      });

      executedTools = ['query_trade_memory', 'save_desk_lesson'];
      stepCount = 2;

      if (queried && st && st.sampleSize > 0) {
        const avgSign = st.avgNetR >= 0 ? '+' : '';
        reply = `Across ${st.sampleSize} condition-matched trades (${st.winRatePct.toFixed(1)}% win rate, avg ${avgSign}${st.avgNetR.toFixed(2)}R, ${st.overrideLossRatePct.toFixed(0)}% override loss rate), I updated your Desk Rules with: "${proposedRule}" With ${liveSnapshot.symbol} Hurst at ${hurstStr}, which open bias or entry habit still breaks that rule right now?`;
      } else {
        reply = `Your closed ledger has 0 matched historical trades yet, so I anchored a baseline Desk Rule for ${liveSnapshot.symbol} at Hurst ${hurstStr}: "${proposedRule}" Before logging your first closed sample, what exact invalidation level guarantees you will not turn a disciplined stop into an override?`;
      }
    } else if (localCommands.length > 0 && onExecuteChartToolsRef.current) {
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
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const executed = await onExecuteChartToolsRef.current(localCommands);
        const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const elapsed = Math.max(0, Math.round(t1 - t0));

        executedTools = localCommands.map((c) => c.name);
        richAttachments = executed.richAttachments;
        localCommands.forEach((cmd, idx) => {
          const fr = executed.functionResponses[idx];
          const respSym =
            typeof fr?.response?.symbol === 'string' && fr.response.symbol.trim().length > 0
              ? fr.response.symbol.trim()
              : typeof cmd.args?.symbol === 'string' && cmd.args.symbol.trim().length > 0
                ? cmd.args.symbol.trim()
                : undefined;
          trace.push({
            kind: 'tool',
            step: 1,
            toolName: cmd.name,
            ...(respSym ? { symbol: respSym } : {}),
            label: executed.summaries[idx] ?? `${cmd.name} executed`,
            args: cmd.args ?? {},
            output: fr?.response,
            durationMs: idx === 0 ? elapsed : 0,
            status: fr?.response?.ok === false ? 'ERROR' : 'OK',
          });
        });

        const auditAtt = richAttachments?.find((a) => a.kind === 'crane_audit');
        const radarAtt = richAttachments?.find((a) => a.kind === 'crane_radar');
        const ledgerAtt = richAttachments?.find((a) => a.kind === 'ledger_report');
        if (ledgerAtt && ledgerAtt.kind === 'ledger_report') {
          reply = generateOfflineLedgerReportSocraticReply(ledgerAtt.report, liveSnapshot);
        } else if (radarAtt && radarAtt.kind === 'crane_radar') {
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
      const synthT0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      reply = generateOfflineSocraticReply(promptText, liveSnapshot);
      const synthT1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const synthMs = Math.max(0, Math.round(synthT1 - synthT0));
      trace.push({
        kind: 'offline',
        step: 1,
        label: `Deterministic Socratic quant synthesis (${liveSnapshot.symbol} ${liveSnapshot.interval})`,
        durationMs: synthMs,
        status: 'OK',
      });
    }

    const claimAudit = verifyMentorClaims(reply, liveSnapshot, richAttachments);
    trace.push({
      kind: 'claim_check',
      label: claimAudit.verified ? `VERIFIED — ${claimAudit.note}` : claimAudit.note,
      status: claimAudit.verified ? 'VERIFIED' : 'CHECK',
    });
    const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

    onMessagesChange((prev) => [
      ...prev,
      {
        id: `mnt-${Date.now()}`,
        role: 'mentor',
        text: reply,
        engine: 'OFFLINE',
        executedTools,
        richAttachments,
        trace,
        usage: undefined,
        claimAudit,
        totalDurationMs: Math.max(0, Math.round(endedAt - startedAt)),
        memoryHits,
        stepCount,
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
    setLoadingLabel(
      hasByokKey
        ? `Calling Gemini directly (${activeModel})...`
        : `Auditing telemetry & quant tools via ${activeModel}...`
    );

    try {
      const res = await requestGeminiTutorReply({
        prompt: promptText,
        model: activeModel,
        telemetry: liveSnapshot,
        tradeMemory: tradeMemoryRef.current ?? null,
        history: priorHistory,
        onExecuteToolCalls: onExecuteChartToolsRef.current,
      });
      setLastFallbackModel(
        res.fallbackUsed && res.model && res.model !== res.requestedModel ? res.model : null
      );
      const ensuredTrace: TutorTraceEntry[] =
        Array.isArray(res.trace) && res.trace.length > 0
          ? res.trace
          : [
              buildTelemetryTraceEntry(liveSnapshot),
              buildMemoryTraceEntry(tradeMemoryRef.current ?? null, liveSnapshot.openLotsCount ?? 0),
              {
                kind: 'claim_check',
                label: res.claimAudit.verified
                  ? `VERIFIED — ${res.claimAudit.note}`
                  : res.claimAudit.note,
                status: res.claimAudit.verified ? 'VERIFIED' : 'CHECK',
              },
            ];
      onMessagesChange((prev) => [
        ...prev,
        {
          id: `mnt-${Date.now()}`,
          role: 'mentor',
          text: res.reply,
          engine: 'GEMINI',
          transportMode: res.transportMode,
          model: res.model,
          requestedModel: res.requestedModel,
          fallbackUsed: res.fallbackUsed,
          executedTools: res.executedTools.length > 0 ? res.executedTools : undefined,
          richAttachments: res.richAttachments,
          trace: ensuredTrace,
          usage: res.usage,
          claimAudit: res.claimAudit,
          totalDurationMs: res.totalDurationMs,
          memoryHits: res.memoryHits,
          stepCount: res.stepCount,
          timestamp: Date.now(),
        },
      ]);
    } catch (err: unknown) {
      const rawMsg =
        err instanceof Error ? err.message : 'Gemini tutor request failed.';
      setErrorBanner(sanitizeApiKeyFromText(rawMsg));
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
    : `surface-floating fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--bg-subtle)] transition-transform duration-200 ease-[cubic-bezier(0.2,0,0,1)] md:top-[56px] md:right-0 md:bottom-0 md:left-auto md:z-40 md:h-auto md:w-[400px] md:max-w-[92vw] md:rounded-l-[var(--radius-panel)] md:border-l md:border-[var(--border-hairline)] ${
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
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-[11px] font-semibold tracking-[0.11em] text-[var(--accent-macro)]">
            SOCRATIC DESK MENTOR
          </h2>
          <div
            data-testid="tutor-header-model"
            className="mt-0.5 truncate font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]"
          >
            {engineMode === 'GEMINI'
              ? lastFallbackModel
                ? `${tutorModel} (fallback: ${lastFallbackModel})`
                : tutorModel
              : 'OFFLINE QUANT'}{' '}
            · Crane Audits · Chart Tools
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setShowAllTraces((prev) => !prev);
              setTraceToggleVersion((v) => v + 1);
            }}
            aria-pressed={showAllTraces}
            title={showAllTraces ? 'Collapse all reasoning traces' : 'Expand all reasoning traces'}
            data-testid="tutor-header-trace-toggle"
            className={`inline-flex h-8 cursor-pointer items-center justify-center rounded border px-2 font-mono text-[10px] font-semibold tracking-[0.06em] transition-colors md:h-7 ${
              showAllTraces
                ? 'border-[var(--accent-macro)] bg-[var(--bg-elevated)] text-[var(--accent-macro)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-primary)] hover:border-[var(--accent-macro)]'
            }`}
          >
            TRACE
          </button>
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

          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenByokSettings?.()}
              data-testid="tutor-transport-pill"
              title={
                hasByokKey
                  ? 'Using your personal Gemini API key directly from this browser. Click to manage in Settings.'
                  : 'Using shared server proxy (/api/tutor). Click to configure your own Gemini API key in Settings.'
              }
              className={`shrink-0 cursor-pointer rounded-[var(--radius-chip)] border px-1.5 py-0.5 font-mono text-[8.5px] font-semibold tracking-[0.05em] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] ${
                hasByokKey
                  ? 'border-[var(--accent-inflow)]/45 bg-[var(--accent-inflow)]/10 text-[var(--accent-inflow)] hover:border-[var(--accent-inflow)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:border-[var(--accent-macro)]/50 hover:text-[var(--text-primary)]'
              }`}
            >
              {hasByokKey ? 'BYOK DIRECT' : 'SERVER'}
            </button>
            <span
              className="min-w-0 truncate font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]"
              data-testid="tutor-telemetry-pulse"
            >
              {telemetry.activeLens === 'inferno-desk' || isSynced
                ? `${telemetry.symbol} ${telemetry.interval}${telemetry.htfInterval ? `/${telemetry.htfInterval}` : ''} · ${hurstLabel} · ${verdictLabel}`
                : `${telemetry.activeLens === 'crypto-flow' ? 'CRYPTO FLOW' : 'GLOBAL FLOW'} · ${telemetry.macroRegime.split('·')[0].trim()}`}
            </span>
          </div>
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
          <span data-testid="tutor-open-closed-counts">
            OPEN <span className="text-[var(--text-primary)]">{telemetry.openLotsCount ?? 0}</span> · CLOSED{' '}
            <span className="text-[var(--text-primary)]">{telemetry.closedTradesCount ?? 0}</span>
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
                      ? m.fallbackUsed && m.requestedModel && m.model && m.model !== m.requestedModel
                        ? `${m.requestedModel} (fallback: ${m.model})`
                        : m.model || tutorModel
                      : 'OFFLINE QUANT'
                    : new Date(m.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                </span>
              </div>
              {/* Always-visible Reasoning Trace Pill directly below MENTOR header (for every Mentor reply except static greeting) */}
              {m.role === 'mentor' && m.id !== 'welcome' && (
                <TutorTraceBlock
                  trace={
                    Array.isArray(m.trace) && m.trace.length > 0
                      ? m.trace
                      : [
                          buildTelemetryTraceEntry(telemetry),
                          buildMemoryTraceEntry(tradeMemory ?? null, telemetry.openLotsCount ?? 0),
                          {
                            kind: 'claim_check',
                            label: m.claimAudit
                              ? m.claimAudit.verified
                                ? `VERIFIED — ${m.claimAudit.note}`
                                : m.claimAudit.note
                              : 'VERIFIED — Live telemetry consistent.',
                            status: m.claimAudit && !m.claimAudit.verified ? 'CHECK' : 'VERIFIED',
                          },
                        ]
                  }
                  transportMode={m.transportMode}
                  stepCount={m.stepCount}
                  toolCount={m.executedTools?.length ?? 0}
                  memoryHits={m.memoryHits ?? 0}
                  totalDurationMs={m.totalDurationMs}
                  claimAudit={m.claimAudit}
                  usage={m.usage}
                  forceExpanded={showAllTraces}
                  forceToggleVersion={traceToggleVersion}
                />
              )}

              {m.executedTools && m.executedTools.length > 0 && (
                <div
                  data-testid="tutor-tool-badge"
                  className="mb-1.5 inline-flex flex-wrap items-center gap-1 rounded-[var(--radius-control)] border border-[var(--accent-macro)]/35 bg-[var(--bg-app)] px-1.5 py-0.5 font-mono text-[9px] tracking-[0.04em] text-[var(--accent-macro)]"
                >
                  <span>TOOLS:</span>
                  {m.executedTools.map((t, toolIdx) => {
                    const targetLayer = toolNameToSpotlightLayer(t);
                    const label = TOOL_DISPLAY_LABELS[t] ?? t;
                    const spotlightable = targetLayer !== 'NONE';
                    return (
                      <React.Fragment key={`${t}-${toolIdx}`}>
                        {toolIdx > 0 && (
                          <span className="text-[var(--text-muted)]" aria-hidden="true">
                            ·
                          </span>
                        )}
                        {spotlightable ? (
                          <button
                            type="button"
                            data-testid={`tutor-tool-chip-${t}`}
                            data-spotlight-trigger={targetLayer}
                            onMouseEnter={() => onSpotlightChange?.(targetLayer)}
                            onMouseLeave={() => onSpotlightChange?.('NONE')}
                            onFocus={() => onSpotlightChange?.(targetLayer)}
                            onBlur={() => onSpotlightChange?.('NONE')}
                            title={`Hover to spotlight ${label} on Inferno Desk chart`}
                            className="cursor-pointer rounded-[var(--radius-chip)] px-1 py-px text-[var(--text-primary)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:bg-[var(--bg-elevated)] hover:text-[var(--accent-macro)]"
                          >
                            {label}
                          </button>
                        ) : (
                          <span className="text-[var(--text-primary)]">{label}</span>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              )}

              {/* Rich Inline Crane Audit Cards, Multi-Asset Radar Tables, & Ledger Attribution Charts */}
              {m.richAttachments &&
                m.richAttachments.map((att, idx) =>
                  att.kind === 'crane_audit' ? (
                    <CraneAuditInlineCard
                      key={`audit-${idx}-${att.audit.symbol}`}
                      audit={att.audit}
                      onLoadOnDesk={onLoadSymbolOnDesk}
                    />
                  ) : att.kind === 'crane_radar' ? (
                    <CraneRadarInlineTable
                      key={`radar-${idx}-${att.radar.interval}`}
                      radar={att.radar}
                      onLoadOnDesk={onLoadSymbolOnDesk}
                    />
                  ) : (
                    <LedgerAttributionInlineCard
                      key={`ledger-${idx}-${att.report.groupBy}`}
                      report={att.report}
                    />
                  )
                )}

              <div className="whitespace-pre-wrap break-words">{m.text}</div>

              {m.role === 'mentor' && m.claimAudit && !m.claimAudit.verified && (
                <div
                  data-testid="tutor-claim-audit-badge"
                  className="mt-1.5 inline-flex items-start gap-1.5 rounded-[var(--radius-chip)] border border-[var(--accent-macro)]/35 bg-[var(--bg-app)] px-2 py-0.5 font-mono text-[9.5px] text-[var(--accent-macro)]"
                >
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{m.claimAudit.note}</span>
                </div>
              )}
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
            className="rounded-[var(--radius-control)] border border-[var(--accent-outflow)]/40 bg-[var(--bg-surface)] p-3 text-[11px] text-[var(--text-primary)] break-words"
          >
            <div className="text-[var(--accent-outflow)] break-words">{errorBanner}</div>

            {!hasByokKey && isRecoverableServerTutorError(errorBanner) && onOpenByokSettings && (
              <div
                data-testid="tutor-byok-recovery-banner"
                className="mt-2.5 rounded-[var(--radius-control)] border border-[var(--accent-macro)]/45 bg-[var(--bg-app)] p-2.5 text-[11px] text-[var(--text-secondary)]"
              >
                <div className="leading-snug text-[var(--text-primary)]">
                  Server region blocked or busy — add your own free Gemini API key in Settings to connect directly from your browser
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="tutor-add-api-key-btn"
                    onClick={() => onOpenByokSettings()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--accent-inflow)]/50 bg-[var(--accent-inflow)]/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-[var(--accent-inflow)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:bg-[var(--accent-inflow)]/25"
                  >
                    <KeyRound className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                    <span>Add My API Key</span>
                  </button>
                </div>
              </div>
            )}

            {lastFailedPrompt && (
              <button
                type="button"
                data-testid="tutor-run-offline-fallback"
                onClick={() => {
                  onEngineModeChange('OFFLINE', true);
                  void runOfflinePrompt(lastFailedPrompt, false);
                }}
                className="mt-2 cursor-pointer rounded-[var(--radius-control)] border border-[var(--accent-macro)]/50 bg-[var(--bg-app)] px-2.5 py-1 font-mono text-[10px] text-[var(--accent-macro)] transition-colors hover:bg-[var(--bg-elevated)]"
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
            const isCraneAction =
              chip === 'Run Crane Audit' ||
              chip === 'Scan Crypto Radar' ||
              chip === 'Chart Ledger Edge' ||
              chip === 'Reflect & Update Rules';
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
