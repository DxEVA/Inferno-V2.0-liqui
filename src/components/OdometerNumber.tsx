import React from 'react';

interface OdometerNumberProps {
  value: string;
  className?: string;
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

/**
 * Mechanical vertical-roll odometer readout for prices, ratios, and Z-scores.
 * Uses exact 1.2em vertical translation strips with tabular-nums to prevent
 * digit bleed and horizontal jitter, while keeping the accessibility tree clean.
 */
export const OdometerNumber: React.FC<OdometerNumberProps> = ({ value, className = '' }) => {
  const chars = Array.from(value);

  return (
    <span className={`num-tabular inline-flex items-baseline font-mono tabular-nums ${className}`}>
      <span className="sr-only">{value}</span>
      <span aria-hidden="true" className="inline-flex items-baseline leading-[1.2em]">
        {chars.map((char, index) => {
          const isDigit = char >= '0' && char <= '9';
          const slotKey = `${chars.length - index}-${isDigit ? 'd' : char}`;

          if (!isDigit) {
            return (
              <span key={slotKey} className="inline-block leading-[1.2em]">
                {char}
              </span>
            );
          }

          const digitNum = Number(char);

          return (
            <span key={slotKey} className="odometer-slot">
              <span
                className="odometer-strip"
                style={{ transform: `translateY(-${(digitNum * 1.2).toFixed(2)}em)` }}
              >
                {DIGITS.map((d) => (
                  <span key={d} className="odometer-digit">
                    {d}
                  </span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
};
