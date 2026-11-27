import React, { useState } from 'react';
import type {
  CryptoFlowWindow,
  CryptoSectorFlowSnapshot,
} from '../services/cryptoSectorFlow';
import {
  CryptoSectorFlowCanvas,
  type CryptoSectorFlowCanvasHandle,
} from './CryptoSectorFlowCanvas';
import { CryptoSectorTreemap } from './CryptoSectorTreemap';
import { FastestMoversPanel } from './FastestMoversPanel';

interface CryptoFlowWorkspaceProps {
  snapshot: CryptoSectorFlowSnapshot;
  canvasRef: React.RefObject<CryptoSectorFlowCanvasHandle | null>;
  onSelectSymbol: (symbol: string) => void;
}

export const CryptoFlowWorkspace: React.FC<CryptoFlowWorkspaceProps> = ({
  snapshot,
  canvasRef,
  onSelectSymbol,
}) => {
  // Default UTC DAY so data is rich immediately on mount
  const [activeWindow, setActiveWindow] = useState<CryptoFlowWindow>('UTC_DAY');

  return (
    <div
      data-testid="crypto-flow-workspace"
      className="flex flex-1 flex-col bg-[var(--bg-app)]"
    >
      {/* Top Band: 68% Left Money Flow Sankey / 32% Right Fastest Movers (stacks vertically < 1024px) */}
      <section
        aria-label="Real-time Crypto Money Flow and Fastest Movers"
        className="grid w-full grid-cols-1 bg-[var(--bg-app)] lg:grid-cols-[minmax(0,68fr)_minmax(0,32fr)]"
      >
        <div className="min-w-0 border-b border-[var(--border-hairline)] lg:border-r lg:border-b-0">
          <CryptoSectorFlowCanvas
            ref={canvasRef}
            snapshot={snapshot}
            activeWindow={activeWindow}
            onWindowChange={setActiveWindow}
            onSelectSymbol={onSelectSymbol}
          />
        </div>

        <div className="min-w-0">
          <FastestMoversPanel
            fastestInflows={snapshot.fastestInflows}
            fastestOutflows={snapshot.fastestOutflows}
            onSelectSymbol={onSelectSymbol}
          />
        </div>
      </section>

      {/* Bottom Full-Width Band: Where Money Moved By Sector Treemap */}
      <CryptoSectorTreemap
        sectors={snapshot.sectors}
        activeWindow={activeWindow}
        onSelectSymbol={onSelectSymbol}
      />
    </div>
  );
};
