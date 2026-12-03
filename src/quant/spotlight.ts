export type CanvasSpotlightLayer =
  | 'NONE'
  | 'GANN'
  | 'OB_FVG'
  | 'VOLUME_PROFILE'
  | 'CVD_MSS'
  | 'RISK_EM'
  | 'AI_TRENDLINE'
  | 'AI_SR';

export type SpotlightTargetGroup =
  | 'GANN'
  | 'OB_FVG'
  | 'VOLUME_PROFILE'
  | 'CVD_MSS'
  | 'RISK_EM'
  | 'AI_TRENDLINE'
  | 'AI_SR';

export interface SpotlightLayerStyle {
  /** Multiplier applied to globalAlpha (smoothly interpolated between 1.0 and 0.28 for non-targeted layers) */
  alpha: number;
  /** Line width multiplier (1.0 normal, up to 1.5 when spotlighted) */
  lineWidthScale: number;
  /** Soft canvas glow blur radius in px (0 when normal, up to 8 when spotlighted) */
  glowBlur: number;
  /** True if this target group is actively highlighted by the current spotlight */
  isHighlighted: boolean;
}

/**
 * Maps a Socratic Tutor executed tool name to the exact InfernoQuantCanvas spotlight layer.
 */
export function toolNameToSpotlightLayer(toolName: string): CanvasSpotlightLayer {
  switch (toolName) {
    case 'mark_trendline':
      return 'AI_TRENDLINE';
    case 'mark_support_resistance':
      return 'AI_SR';
    case 'mark_volume_profile':
      return 'VOLUME_PROFILE';
    case 'mark_order_blocks':
      return 'OB_FVG';
    case 'run_crane_strike_audit':
      return 'RISK_EM';
    default:
      return 'NONE';
  }
}

/**
 * Pure deterministic spotlight visual resolver for 60fps canvas rendering.
 * `blend` is in [0, 1] (interpolated smoothly over 150ms inside requestAnimationFrame).
 *
 * When Gate 2 ('OB_FVG') is hovered, both OB/FVG and Gann structural confluence highlight together,
 * while non-targeted overlay layers dim smoothly to 0.28 opacity.
 */
export function resolveSpotlightVisualState(
  activeSpotlight: CanvasSpotlightLayer,
  group: SpotlightTargetGroup,
  blend: number
): SpotlightLayerStyle {
  const clampedBlend = Math.max(0, Math.min(1, blend));
  if (activeSpotlight === 'NONE' || clampedBlend <= 0.001) {
    return {
      alpha: 1,
      lineWidthScale: 1,
      glowBlur: 0,
      isHighlighted: false,
    };
  }

  const isMatch =
    activeSpotlight === group ||
    (activeSpotlight === 'OB_FVG' && group === 'GANN');

  if (isMatch) {
    return {
      alpha: 1,
      lineWidthScale: 1 + 0.5 * clampedBlend,
      glowBlur: 8 * clampedBlend,
      isHighlighted: true,
    };
  }

  // Smoothly dim non-targeted overlay layers down to 0.28 opacity
  return {
    alpha: 1 - (1 - 0.28) * clampedBlend,
    lineWidthScale: 1,
    glowBlur: 0,
    isHighlighted: false,
  };
}
