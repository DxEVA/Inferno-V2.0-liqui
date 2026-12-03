export type ThemeMode = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'inferno_theme';

export interface CanvasThemePalette {
  mode: ThemeMode;
  // Core surfaces & borders
  bgApp: string;
  bgSurface: string;
  bgSubtle: string;
  bgTooltip: string;
  bgPill: string;
  bgWallStrip: string;
  borderHairline: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textInverse: string;
  // Semantic accents
  inflow: string;
  inflowSoft: string;
  inflowStrong: string;
  inflowBg: string;
  outflow: string;
  outflowSoft: string;
  outflowStrong: string;
  outflowBg: string;
  macro: string;
  macroSoft: string;
  macroBg: string;
  // Canvas structural guides & chart grid
  canvasGuide: string;
  canvasGuideStrong: string;
  chartGrid: string;
  chartBorder: string;
  crosshair: string;
  crosshairPillBg: string;
  // Liquidity Flow Canvas specifics
  coreFill: string;
  coreHalo: string;
  coreRingOuter: string;
  coreRingInner: string;
  conduitMuted: string;
  pillarDivider: string;
  // Crypto Flow Sankey specifics
  sankeyBg: string;
  sankeyRibbonMuted: string;
  sankeyDivider: string;
  sankeyHubBg: string;
  sankeyNodeBg: string;
  // Global Sessions Map specifics
  mapNightDot: string;
  mapSunlitDot: string;
  mapTerminatorLine: string;
  mapDayShading: string;
  // Inferno Quant Canvas specifics
  candleUp: string;
  candleDown: string;
  vwapColor: string;
  vpBarNeutral: string;
  vpBarVa: string;
  vpBadgeBg: string;
  vpBadgeText: string;
  obBullFill: string;
  obBullStroke: string;
  obBearFill: string;
  obBearStroke: string;
  fvgBullFill: string;
  fvgBearFill: string;
  pnlPosBg: string;
  pnlNegBg: string;
  // Treemap neutral tile
  treemapNeutral: string;
  // Fear & Greed arc track
  gaugeTrack: string;
}

export const DARK_CANVAS_PALETTE: CanvasThemePalette = {
  mode: 'dark',
  bgApp: '#090A0D',
  bgSurface: '#111318',
  bgSubtle: '#0D0F14',
  bgTooltip: 'rgba(17, 19, 24, 0.94)',
  bgPill: 'rgba(9, 10, 13, 0.92)',
  bgWallStrip: '#0C0E13',
  borderHairline: '#1D2028',
  textPrimary: '#F4F5F7',
  textSecondary: '#C8CDD8',
  textMuted: '#717684',
  textInverse: '#090A0D',
  inflow: '#10B981',
  inflowSoft: 'rgba(16, 185, 129, 0.16)',
  inflowStrong: 'rgba(16, 185, 129, 0.72)',
  inflowBg: '#0E241C',
  outflow: '#F43F5E',
  outflowSoft: 'rgba(244, 63, 94, 0.16)',
  outflowStrong: 'rgba(244, 63, 94, 0.72)',
  outflowBg: '#291219',
  macro: '#D4A853',
  macroSoft: 'rgba(212, 168, 83, 0.18)',
  macroBg: '#2A2314',
  canvasGuide: 'rgba(255, 255, 255, 0.05)',
  canvasGuideStrong: 'rgba(255, 255, 255, 0.11)',
  chartGrid: '#151820',
  chartBorder: '#1D2028',
  crosshair: 'rgba(148, 156, 174, 0.35)',
  crosshairPillBg: '#1D2028',
  coreFill: '#0D1016',
  coreHalo: 'rgba(212, 168, 83, 0.08)',
  coreRingOuter: 'rgba(29, 32, 40, 0.95)',
  coreRingInner: 'rgba(212, 168, 83, 0.42)',
  conduitMuted: 'rgba(113, 118, 132, 0.16)',
  pillarDivider: '#1D2028',
  sankeyBg: '#090A0D',
  sankeyRibbonMuted: 'rgba(113, 118, 132, 0.14)',
  sankeyDivider: '#1D2028',
  sankeyHubBg: '#111318',
  sankeyNodeBg: '#111318',
  mapNightDot: '#232834',
  mapSunlitDot: '#1E6B8C',
  mapTerminatorLine: 'rgba(212, 168, 83, 0.36)',
  mapDayShading: 'rgba(30, 107, 140, 0.08)',
  candleUp: '#10B981',
  candleDown: '#F43F5E',
  vwapColor: '#D4A853',
  vpBarNeutral: 'rgba(113, 118, 132, 0.24)',
  vpBarVa: 'rgba(148, 163, 184, 0.36)',
  vpBadgeBg: '#181C25',
  vpBadgeText: '#A1A6B4',
  obBullFill: 'rgba(16, 185, 129, 0.11)',
  obBullStroke: 'rgba(16, 185, 129, 0.48)',
  obBearFill: 'rgba(244, 63, 94, 0.11)',
  obBearStroke: 'rgba(244, 63, 94, 0.48)',
  fvgBullFill: 'rgba(16, 185, 129, 0.08)',
  fvgBearFill: 'rgba(244, 63, 94, 0.08)',
  pnlPosBg: '#0E241C',
  pnlNegBg: '#291219',
  treemapNeutral: '#181C24',
  gaugeTrack: '#1D2028',
};

export const LIGHT_CANVAS_PALETTE: CanvasThemePalette = {
  mode: 'light',
  bgApp: '#F8F9FB',
  bgSurface: '#FFFFFF',
  bgSubtle: '#F1F3F6',
  bgTooltip: 'rgba(255, 255, 255, 0.96)',
  bgPill: 'rgba(255, 255, 255, 0.95)',
  bgWallStrip: '#F1F3F6',
  borderHairline: '#E2E6ED',
  textPrimary: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',
  textInverse: '#FFFFFF',
  inflow: '#059669',
  inflowSoft: 'rgba(5, 150, 105, 0.14)',
  inflowStrong: 'rgba(5, 150, 105, 0.78)',
  inflowBg: '#ECFDF5',
  outflow: '#E11D48',
  outflowSoft: 'rgba(225, 29, 72, 0.13)',
  outflowStrong: 'rgba(225, 29, 72, 0.78)',
  outflowBg: '#FFF1F2',
  macro: '#B45309',
  macroSoft: 'rgba(180, 83, 9, 0.14)',
  macroBg: '#FEF3C7',
  canvasGuide: 'rgba(15, 23, 42, 0.09)',
  canvasGuideStrong: 'rgba(15, 23, 42, 0.16)',
  chartGrid: '#E5E7EB',
  chartBorder: '#E2E6ED',
  crosshair: 'rgba(15, 23, 42, 0.34)',
  crosshairPillBg: '#0F172A',
  coreFill: '#FFFFFF',
  coreHalo: 'rgba(180, 83, 9, 0.08)',
  coreRingOuter: 'rgba(226, 230, 237, 0.95)',
  coreRingInner: 'rgba(180, 83, 9, 0.45)',
  conduitMuted: 'rgba(100, 116, 139, 0.22)',
  pillarDivider: '#E2E6ED',
  sankeyBg: '#F8F9FB',
  sankeyRibbonMuted: 'rgba(100, 116, 139, 0.18)',
  sankeyDivider: '#E2E6ED',
  sankeyHubBg: '#FFFFFF',
  sankeyNodeBg: '#FFFFFF',
  mapNightDot: '#CBD5E1',
  mapSunlitDot: '#0284C7',
  mapTerminatorLine: 'rgba(180, 83, 9, 0.44)',
  mapDayShading: 'rgba(2, 132, 199, 0.08)',
  candleUp: '#059669',
  candleDown: '#E11D48',
  vwapColor: '#B45309',
  vpBarNeutral: 'rgba(100, 116, 139, 0.22)',
  vpBarVa: 'rgba(71, 85, 105, 0.32)',
  vpBadgeBg: '#F1F3F6',
  vpBadgeText: '#475569',
  obBullFill: 'rgba(5, 150, 105, 0.11)',
  obBullStroke: 'rgba(5, 150, 105, 0.56)',
  obBearFill: 'rgba(225, 29, 72, 0.10)',
  obBearStroke: 'rgba(225, 29, 72, 0.56)',
  fvgBullFill: 'rgba(5, 150, 105, 0.08)',
  fvgBearFill: 'rgba(225, 29, 72, 0.08)',
  pnlPosBg: '#ECFDF5',
  pnlNegBg: '#FFF1F2',
  treemapNeutral: '#E9EDF3',
  gaugeTrack: '#E2E6ED',
};

export const DESIGN_RADII = {
  panel: '10px',
  control: '6px',
  chip: '4px',
} as const;

export const FLOATING_ELEVATION = {
  dark: {
    outline: '1px solid oklch(1 0 0 / 0.08)',
    shadow: '0 1px 2px oklch(0 0 0 / 0.45), 0 12px 32px -8px oklch(0 0 0 / 0.65)',
  },
  light: {
    outline: '1px solid oklch(0 0 0 / 0.08)',
    shadow: '0 1px 2px oklch(0 0 0 / 0.06), 0 12px 28px -8px oklch(0 0 0 / 0.12)',
  },
} as const;

export function getCanvasTheme(theme: ThemeMode): CanvasThemePalette {
  return theme === 'light' ? LIGHT_CANVAS_PALETTE : DARK_CANVAS_PALETTE;
}

export function resolveStoredTheme(raw: string | null | undefined): ThemeMode {
  return raw === 'light' ? 'light' : 'dark';
}
