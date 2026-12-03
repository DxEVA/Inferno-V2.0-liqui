import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import {
  filterCryptoUniverse,
  formatCompactQuoteVolume,
  formatCryptoPrice,
  type CryptoTickerItem,
} from '../services/cryptoUniverse';

interface CryptoSymbolPickerProps {
  activeSymbol: string;
  universe: CryptoTickerItem[];
  onSelectSymbol: (symbol: string) => void;
}

export const CryptoSymbolPicker: React.FC<CryptoSymbolPickerProps> = ({
  activeSymbol,
  universe,
  onSelectSymbol,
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

  const filtered = useMemo(
    () => filterCryptoUniverse(universe, query, 80),
    [universe, query]
  );

  useEffect(() => {
    if (!open) return;

    const updatePosition = () => {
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
    inputRef.current?.focus();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  const handleSelect = (sym: string) => {
    onSelectSymbol(sym);
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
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

      {open && (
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
          {/* Search Input Header */}
          <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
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
              data-testid="all-crypto-search-input"
              className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/75 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear crypto search"
                className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Column Subheader */}
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-1 font-mono text-[9px] tracking-[0.06em] text-[var(--text-muted)]">
            <span>PAIR · 24H VOL (&gt;$5M)</span>
            <span>PRICE · 24H %</span>
          </div>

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
