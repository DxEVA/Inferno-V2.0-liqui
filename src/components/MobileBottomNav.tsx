import React from 'react';
import { Activity, BookOpen, Globe, Layers } from 'lucide-react';
import type { TerminalLens } from './TopHeader';

interface MobileBottomNavProps {
  activeLens: TerminalLens;
  onLensChange: (lens: TerminalLens) => void;
  tutorOpen: boolean;
  onToggleTutor: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeLens,
  onLensChange,
  tutorOpen,
  onToggleTutor,
}) => {
  const navItems: Array<{
    id: TerminalLens;
    label: string;
    testId: string;
    activeClass: string;
    Icon: React.FC<{
      className?: string;
      strokeWidth?: number;
      fill?: string;
      fillOpacity?: number;
    }>;
  }> = [
    {
      id: 'global-flow',
      label: 'Global',
      testId: 'mobile-nav-global',
      activeClass: 'text-[var(--text-primary)]',
      Icon: Globe,
    },
    {
      id: 'crypto-flow',
      label: 'Crypto',
      testId: 'mobile-nav-crypto',
      activeClass: 'text-[var(--accent-inflow)]',
      Icon: Layers,
    },
    {
      id: 'inferno-desk',
      label: 'Desk',
      testId: 'mobile-nav-desk',
      activeClass: 'text-[var(--accent-macro)]',
      Icon: Activity,
    },
  ];

  return (
    <nav
      aria-label="Mobile terminal navigation"
      data-testid="mobile-bottom-nav"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      <div className="grid grid-cols-4">
        {navItems.map(({ id, label, testId, activeClass, Icon }) => {
          const active = !tutorOpen && activeLens === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={testId}
              data-active={active ? 'true' : 'false'}
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                if (tutorOpen) onToggleTutor();
                onLensChange(id);
              }}
              className={`relative flex min-h-[52px] cursor-pointer flex-col items-center justify-center gap-0.5 font-mono text-[10px] tracking-[0.04em] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] ${
                active ? `${activeClass} font-semibold` : 'text-[var(--text-muted)]'
              }`}
            >
              {active && (
                <span
                  className="absolute top-0 inset-x-4 h-[2px] bg-current"
                  aria-hidden="true"
                />
              )}
              <Icon
                className="h-4 w-4"
                strokeWidth={active ? 1.85 : 1.5}
                fill={active ? 'currentColor' : 'none'}
                fillOpacity={active ? 0.2 : 0}
              />
              <span>{label}</span>
            </button>
          );
        })}

        <button
          type="button"
          data-testid="mobile-nav-tutor"
          data-active={tutorOpen ? 'true' : 'false'}
          aria-pressed={tutorOpen}
          onClick={onToggleTutor}
          className={`relative flex min-h-[52px] cursor-pointer flex-col items-center justify-center gap-0.5 font-mono text-[10px] tracking-[0.04em] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] ${
            tutorOpen
              ? 'font-semibold text-[var(--accent-macro)]'
              : 'text-[var(--text-muted)]'
          }`}
        >
          {tutorOpen && (
            <span
              className="absolute top-0 inset-x-4 h-[2px] bg-current"
              aria-hidden="true"
            />
          )}
          <BookOpen
            className="h-4 w-4"
            strokeWidth={tutorOpen ? 1.85 : 1.5}
            fill={tutorOpen ? 'currentColor' : 'none'}
            fillOpacity={tutorOpen ? 0.2 : 0}
          />
          <span>Tutor</span>
        </button>
      </div>
    </nav>
  );
};
