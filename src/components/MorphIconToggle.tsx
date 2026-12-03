import React, { useEffect, useRef, useState } from 'react';

interface MorphIconToggleProps {
  /** When false renders `primary`; when true renders `secondary` */
  active: boolean;
  primary: React.ReactNode;
  secondary: React.ReactNode;
  /** Square wrapper sizing classes (e.g., "h-3.5 w-3.5") */
  sizeClassName?: string;
}

/**
 * Zero-dependency blur-scale icon morph (scale 0.25 -> 1, opacity 0 -> 1, blur 4px -> 0 over 180ms).
 * Never animates the default state on initial page load — transitions engage only after `active`
 * changes post-mount.
 */
export const MorphIconToggle: React.FC<MorphIconToggleProps> = ({
  active,
  primary,
  secondary,
  sizeClassName = 'h-3.5 w-3.5',
}) => {
  const prevRef = useRef<boolean>(active);
  const [hasToggled, setHasToggled] = useState(false);

  useEffect(() => {
    if (prevRef.current !== active) {
      prevRef.current = active;
      setHasToggled(true);
    }
  }, [active]);

  return (
    <span
      className={`icon-morph-stack shrink-0 ${sizeClassName}`}
      data-animated={hasToggled ? 'true' : 'false'}
      aria-hidden="true"
    >
      <span className="icon-morph-layer" data-active={!active ? 'true' : 'false'}>
        {primary}
      </span>
      <span className="icon-morph-layer" data-active={active ? 'true' : 'false'}>
        {secondary}
      </span>
    </span>
  );
};
