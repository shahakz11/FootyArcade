/**
 * Canonical Playmaker ("Editorial Emerald") dark-surface brand color tokens,
 * typography stacks, and 1080x1920 vertical social safe-zone bounds.
 *
 * Single source of truth: ../../brand_tokens.json (mirrored by MARKETING.md
 * and scripts/brand_tokens.py).
 */

import brandTokens from '../../brand_tokens.json';

export const BRAND_COLORS = {
  DARK_EMERALD: brandTokens.colors.DARK_EMERALD,
  EDITORIAL_EMERALD: brandTokens.colors.EDITORIAL_EMERALD,
  DEEP_SLATE: brandTokens.colors.DEEP_SLATE,
  SLATE_CARD: brandTokens.colors.SLATE_CARD,
  TEXT_CRISP: brandTokens.colors.TEXT_CRISP,
  MUTED_SLATE: brandTokens.colors.MUTED_SLATE,
  CTA_INK: brandTokens.colors.CTA_INK,
} as const;

export const SAFE_ZONE = {
  FRAME_WIDTH: brandTokens.safe_zone.FRAME_WIDTH,
  FRAME_HEIGHT: brandTokens.safe_zone.FRAME_HEIGHT,
  SAFE_TOP: brandTokens.safe_zone.SAFE_TOP,
  SAFE_BOTTOM: brandTokens.safe_zone.SAFE_BOTTOM,
  SAFE_LEFT: brandTokens.safe_zone.SAFE_LEFT,
  SAFE_RIGHT: brandTokens.safe_zone.SAFE_RIGHT,
  RIGHT_RAIL_Y_MIN: brandTokens.safe_zone.RIGHT_RAIL_Y_MIN,
  RIGHT_RAIL_Y_MAX: brandTokens.safe_zone.RIGHT_RAIL_Y_MAX,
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
  HEADLINE: brandTokens.fonts.HEADLINE,
  UI: brandTokens.fonts.UI,
  DATA: brandTokens.fonts.DATA,
} as const;
