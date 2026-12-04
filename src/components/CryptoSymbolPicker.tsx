import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import {
  filterCryptoUniverse,
  formatCompactQuoteVolume,
  formatCryptoPrice,
  QUICK_PICK_SYMBOLS,
  type CryptoTickerItem,
} from '../services/cryptoUniverse';

interface CryptoSymbolPickerProps {
  activeSymbol: string;
  universe: CryptoTickerItem[];
  onSelectSymbol: (symbol: string) => void;
  variant?: 'desktop' | 'mobile';
  showQuickPicks?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export const CryptoSymbolPicker: React.FC<CryptoSymbolPickerProps> = ({
  activeSymbol,
  universe,
  onSelectSymbol,
  variant = 'desktop',
  showQuickPicks = false,
  onOpenChange,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number; width: number } | null>(
    null
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isMobileSheet = variant === 'mobile';

  const setOpenState = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpen((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      if (resolved !== prev) {
        onOpenChange?.(resolved);
      }
      return resolved;
    });
  };

  const filtered = useMemo(
    () => filterCryptoUniverse(universe, query, 80),
    [universe, query]
  );

  useEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      if (isMobileSheet) return;
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const vw = window.innerWidth;
      const desiredW = Math.min(310, vw - 16);
      const clampedLeft = Math.max(8, Math.min(rect.left, vw - desiredW - 8));
      setPopoverPos({
        top: rect.bottom + 6,
        left: clampedLeft,
        width: desiredW,
      });
    };

    updatePosition();
    if (!isMobileSheet) {
      inputRef.current?.focus();
    }

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpenState(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenState(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    if (!isMobileSheet) {
      window.addEventListener('resize', updatePosition);
      window.addEventListener('scroll', updatePosition, true);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
      if (!isMobileSheet) {
        window.removeEventListener('resize', updatePosition);
        window.removeEventListener('scroll', updatePosition, true);
      }
    };
  }, [open, isMobileSheet]);

  const handleSelect = (sym: string) => {
    onSelectSymbol(sym);
    setOpenState(false);
    setQuery('');
  };

  const quickPicksSection = showQuickPicks ? (
    <div
      data-testid="mobile-pair-quick-picks"
      className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5"
    >
      <div className="mb-1.5 font-mono text-[9px] font-medium uppercase tracking-[0.08em] text-[var(--text-muted)]">
        Pinned Majors
      </div>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
        {QUICK_PICK_SYMBOLS.map((sym) => {
          const isCurrent = sym === activeSymbol;
          return (
            <button
              key={sym}
              type="button"
              onClick={() => handleSelect(sym)}
              aria-pressed={isCurrent}
              data-testid={`mobile-quick-sym-${sym}`}
              className={`num-tabular flex min-h-[36px] cursor-pointer items-center justify-center rounded-[var(--radius-control)] border px-2 font-mono text-[10.5px] font-semibold transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] ${
                isCurrent
                  ? 'border-[var(--accent-macro)]/70 bg-[var(--bg-elevated)] text-[var(--accent-macro)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              {sym}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  const listContent = (
    <>
      {quickPicksSection}

      {/* Search Input Header */}
      <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-app)] px-3 py-2">
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && filtered.length > 0) {
              e.preventDefault();
              handleSelect(filtered[0].symbol);
            }
          }}
          placeholder="Search Binance USDT (SUI, LINK, AVAX...)"
          data-testid={isMobileSheet ? 'mobile-crypto-search-input' : 'all-crypto-search-input'}
          className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/75 focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear crypto search"
            className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        )}
      </div>

      {/* Column Subheader */}
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-1 font-mono text-[9px] tracking-[0.06em] text-[var(--text-muted)]">
        <span>PAIR · 24H VOL (&gt;$5M)</span>
        <span>PRICE · 24H %</span>
      </div>
    </>
  );

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      {isMobileSheet ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpenState((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`Select trading pair, currently ${activeSymbol}`}
          data-testid="mobile-pair-picker-trigger"
          className={`num-tabular inline-flex min-h-[34px] max-w-[132px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border px-2.5 font-mono text-[11.5px] font-bold tracking-[0.02em] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] ${
            open
              ? 'border-[var(--accent-macro)]/70 bg-[var(--bg-elevated)] text-[var(--accent-macro)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
          }`}
        >
          <span className="truncate">{activeSymbol}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-[140ms] ${
              open ? 'rotate-180 text-[var(--accent-macro)]' : ''
            }`}
            strokeWidth={1.5}
          />
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpenState((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="listbox"
          data-testid="all-crypto-picker-trigger"
          className={`inline-flex min-h-[32px] cursor-pointer items-center gap-1 whitespace-nowrap rounded-[var(--radius-control)] border px-2 py-0.5 font-mono text-[10px] tracking-[0.04em] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] lg:min-h-0 ${
            open
              ? 'border-[var(--accent-macro)]/60 bg-[var(--bg-elevated)] text-[var(--accent-macro)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
          }`}
        >
          <span>+ ALL CRYPTO</span>
          <ChevronDown className="h-3 w-3" strokeWidth={1.75} />
        </button>
      )}

      {open && isMobileSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Select trading pair"
          data-testid="mobile-pair-sheet"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setOpenState(false);
            }
          }}
        >
          <div
            ref={popoverRef}
            className="surface-floating flex max-h-[82vh] w-full flex-col overflow-hidden rounded-t-[var(--radius-panel)] bg-[var(--bg-surface)] pb-[env(safe-area-inset-bottom)] sm:max-w-[420px] sm:rounded-[var(--radius-panel)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] font-semibold tracking-[0.08em] text-[var(--text-primary)]">
                  SELECT PAIR
                </span>
                <span className="num-tabular font-mono text-[10px] text-[var(--text-muted)]">
                  {activeSymbol}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOpenState(false)}
                aria-label="Close pair picker"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            {listContent}
            <div
              role="listbox"
              aria-label="Binance Spot USDT pairs"
              className="min-h-0 flex-1 divide-y divide-[var(--border-hairline)]/50 overflow-y-auto"
            >
              {filtered.length === 0 ? (
                <div className="px-3 py-6 text-center font-mono text-[11px] text-[var(--text-muted)]">
                  No active Binance USDT pair matches &ldquo;{query}&rdquo;
                </div>
              ) : (
                filtered.map((item) => {
                  const isActive = item.symbol === activeSymbol;
                  const isUp = item.changePct24h >= 0;
                  return (
                    <button
                      key={item.symbol}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-testid={`mobile-crypto-option-${item.symbol}`}
                      onClick={() => handleSelect(item.symbol)}
                      className={`flex min-h-[42px] w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left font-mono text-[11px] tabular-nums transition-colors ${
                        isActive
                          ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="font-semibold text-[var(--text-primary)]">{item.symbol}</span>
                        {item.isCurated && (
                          <span className="rounded-[var(--radius-chip)] border border-[var(--accent-macro)]/35 px-1 text-[8.5px] text-[var(--accent-macro)]">
                            CORE
                          </span>
                        )}
                        <span className="text-[10px] text-[var(--text-muted)]">
                          {formatCompactQuoteVolume(item.quoteVolume24h)}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="num-tabular text-[var(--text-primary)]">
                          {item.price > 0 ? formatCryptoPrice(item.price) : '--'}
                        </span>
                        <span
                          className={`num-tabular w-[52px] text-right ${
                            isUp ? 'text-[var(--accent-inflow)]' : 'text-[var(--accent-outflow)]'
                          }`}
                        >
                          {item.price > 0
                            ? `${isUp ? '+' : ''}${item.changePct24h.toFixed(2)}%`
                            : '--'}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-app)] px-3 py-1.5 font-mono text-[9.5px] text-[var(--text-muted)]">
              <span>{universe.length} ACTIVE USDT PAIRS</span>
              <span>BINANCE SPOT</span>
            </div>
          </div>
        </div>
      )}

      {open && !isMobileSheet && (
        <div
          ref={popoverRef}
          data-testid="all-crypto-picker-popover"
          style={
            popoverPos
              ? {
                  position: 'fixed',
                  top: `${popoverPos.top}px`,
                  left: `${popoverPos.left}px`,
                  width: `${popoverPos.width}px`,
                }
              : undefined
          }
          className="surface-floating fixed z-50 w-[310px] max-w-[calc(100vw-16px)] overflow-hidden rounded-[var(--radius-panel)] bg-[var(--bg-surface)]"
        >
          {listContent}

          {/* Scrollable Universe List */}
          <div
            role="listbox"
            aria-label="Binance Spot USDT pairs"
            className="max-h-[296px] divide-y divide-[var(--border-hairline)]/50 overflow-y-auto"
          >
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center font-mono text-[10.5px] text-[var(--text-muted)]">
                No active Binance USDT pair matches &ldquo;{query}&rdquo;
              </div>
            ) : (
              filtered.map((item) => {
                const isActive = item.symbol === activeSymbol;
                const isUp = item.changePct24h >= 0;
                return (
                  <button
                    key={item.symbol}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-testid={`crypto-option-${item.symbol}`}
                    onClick={() => handleSelect(item.symbol)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left font-mono text-[10.5px] tabular-nums transition-colors ${
                      isActive
                        ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="font-medium text-[var(--text-primary)]">{item.symbol}</span>
                      {item.isCurated && (
                        <span className="border border-[var(--accent-macro)]/35 px-1 text-[8.5px] text-[var(--accent-macro)]">
                          CORE
                        </span>
                      )}
                      <span className="text-[9.5px] text-[var(--text-muted)]">
                        {formatCompactQuoteVolume(item.quoteVolume24h)}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-[var(--text-primary)]">
                        {item.price > 0 ? formatCryptoPrice(item.price) : '--'}
                      </span>
                      <span
                        className={`w-[48px] text-right ${
                          isUp ? 'text-[var(--accent-inflow)]' : 'text-[var(--accent-outflow)]'
                        }`}
                      >
                        {item.price > 0
                          ? `${isUp ? '+' : ''}${item.changePct24h.toFixed(2)}%`
                          : '--'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-app)] px-3 py-1 font-mono text-[9px] text-[var(--text-muted)]">
            <span>{universe.length} ACTIVE USDT PAIRS</span>
            <span>BINANCE SPOT</span>
          </div>
        </div>
      )}
    </div>
  );
};
