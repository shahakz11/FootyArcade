/**
 * Canonical Playmaker ("Pitch Neon") brand color tokens, typography stacks,
 * and 1080x1920 vertical social safe-zone bounds.
 *
 * Parity source: MARKETING.md and scripts/brand_tokens.py.
 */

export const BRAND_COLORS = {
  PITCH_NEON: '#39FF14',
  PITCH_BLACK: '#0E0E0E',
  DEEP_CHARCOAL: '#131313',
  TEXT_CRISP: '#E5E2E1',
  MUTED_SLATE: '#A3A3A3',
} as const;

export const SAFE_ZONE = {
  FRAME_WIDTH: 1080,
  FRAME_HEIGHT: 1920,
  SAFE_TOP: 240,
  SAFE_BOTTOM: 1520,
  SAFE_LEFT: 48,
  SAFE_RIGHT: 920,
  RIGHT_RAIL_Y_MIN: 900,
  RIGHT_RAIL_Y_MAX: 1650,
} as const;

export const LAYOUT_ZONES = {
  HUD_TOP: SAFE_ZONE.SAFE_TOP,
  CARD_BAND_TOP: 472,
  CARD_HEIGHT: 440,
  MODAL_BAND_TOP: 476,
  PRESENTER_SCALE: 0.82,
  PRESENTER_BOTTOM_OFFSET: -30,
} as const;

export const BRAND_FONTS = {
  HEADLINE: "'Anton', sans-serif",
  UI: "'Space Grotesk', sans-serif",
  DATA: "'Archivo Narrow', sans-serif",
} as const;
