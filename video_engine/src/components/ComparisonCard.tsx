import React from 'react';
import { Img, interpolate, spring, staticFile, useVideoConfig } from 'remotion';
import {
  DecisionSide,
  PlayerCard,
  formatPlayerAge,
  getPlayerFormattedValue,
  getPlayerPosition,
} from '../types';
import { BRAND_COLORS, BRAND_FONTS, LAYOUT_ZONES } from '../theme';

export const COMPARISON_CARD_WIDTH = 400;
export const COMPARISON_CARD_HEIGHT = LAYOUT_ZONES.CARD_HEIGHT;
export const WINNER_SCALE = 1.05;
export const LOSER_SCALE = 0.94;

export function getPlayerInitials(name: string): string {
  const parts = (name || '')
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (parts.length === 0) {
    return 'PM';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  const first = parts[0].charAt(0);
  const last = parts[parts.length - 1].charAt(0);
  return `${first}${last}`.toUpperCase();
}

interface ComparisonCardProps {
  player: PlayerCard;
  side: DecisionSide;
  isDecided: boolean;
  isWinner: boolean;
  statMargin?: string;
  criterion?: string;
  localFrame: number;
  decisionOffsetFrames?: number;
  lang?: 'en' | 'es' | 'pt';
}

export const ComparisonCard: React.FC<ComparisonCardProps> = ({
  player,
  side,
  isDecided,
  isWinner,
  statMargin,
  criterion,
  localFrame,
  decisionOffsetFrames,
  lang = 'en',
}) => {
  const { fps } = useVideoConfig();
  const [failedPortraitSrc, setFailedPortraitSrc] = React.useState<string | null>(null);

  // Spring entry physics for the card
  const enterSpring = spring({
    frame: localFrame,
    fps,
    config: {
      damping: 14,
      stiffness: 120,
    },
  });

  const translateY = interpolate(enterSpring, [0, 1], [60, 0]);
  const entryOpacity = interpolate(enterSpring, [0, 1], [0, 1]);

  const resolvedDecisionOffsetFrames = decisionOffsetFrames ?? Math.round(1.1 * fps);

  // Decision spring animation (after decision point)
  const decisionSpring = isDecided
    ? spring({
        frame: Math.max(0, localFrame - resolvedDecisionOffsetFrames),
        fps,
        config: {
          damping: 12,
          stiffness: 140,
        },
      })
    : 0;

  // Scale & Opacity adjustments on decision
  const scale = isDecided
    ? isWinner
      ? interpolate(decisionSpring, [0, 1], [1, WINNER_SCALE])
      : interpolate(decisionSpring, [0, 1], [1, LOSER_SCALE])
    : 1;

  const cardOpacity =
    isDecided && !isWinner ? interpolate(decisionSpring, [0, 1], [1, 0.25]) : entryOpacity;

  const filterStyle =
    isDecided && !isWinner ? `grayscale(${interpolate(decisionSpring, [0, 1], [0, 65])}%)` : 'none';

  const name =
    player.name ||
    (lang === 'es'
      ? 'Jugador desconocido'
      : lang === 'pt'
        ? 'Jogador desconhecido'
        : 'Unknown Player');
  const initials = getPlayerInitials(name);
  const formattedStat = getPlayerFormattedValue(player);
  const crestPath = player.club_crest || '';
  const crestSrc = crestPath.startsWith('http')
    ? crestPath
    : staticFile(crestPath || 'assets/badges/real_madrid.png');

  const rawImageUrl = (player.image_url || '').trim();
  const portraitSrc = rawImageUrl
    ? rawImageUrl.startsWith('http://') ||
      rawImageUrl.startsWith('https://') ||
      rawImageUrl.startsWith('data:')
      ? rawImageUrl
      : staticFile(rawImageUrl.replace(/^\/+/, ''))
    : '';
  const showPortrait = Boolean(portraitSrc) && failedPortraitSrc !== portraitSrc;
  const shirtNum = player.shirt_number;
  const flag = player.flag || '⚽';
  const position = getPlayerPosition(player, lang);
  const ageLabel = formatPlayerAge(player.age_at_match, lang);

  return (
    <div
      style={{
        width: COMPARISON_CARD_WIDTH,
        height: COMPARISON_CARD_HEIGHT,
        position: 'relative',
        opacity: cardOpacity,
        transform: `translateY(${translateY}px) scale(${scale})`,
        transformOrigin: side === 'left' ? 'center left' : 'center right',
        filter: filterStyle,
        borderRadius: 24,
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        boxSizing: 'border-box',
        background: isDecided && isWinner ? 'rgba(6, 78, 59, 0.35)' : 'rgba(30, 41, 59, 0.92)',
        border:
          isDecided && isWinner
            ? `3px solid ${BRAND_COLORS.DARK_EMERALD}`
            : '2px solid rgba(148, 163, 184, 0.18)',
        boxShadow:
          isDecided && isWinner
            ? '0 0 40px rgba(16, 185, 129, 0.55), inset 0 0 18px rgba(16, 185, 129, 0.25)'
            : '0 16px 40px rgba(2, 6, 23, 0.55)',
      }}
    >
      {/* Top Bar: Club Badge & Shirt Number */}
      <div
        style={{
          width: '100%',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          zIndex: 2,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Img
            src={crestSrc}
            style={{
              width: 38,
              height: 38,
              objectFit: 'contain',
              filter: 'drop-shadow(0 3px 6px rgba(0,0,0,0.5))',
            }}
          />
          <span
            style={{
              color: BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.UI,
              fontSize: 14,
              fontWeight: 700,
              letterSpacing: '0.04em',
              maxWidth: 180,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {player.club_name || ''}
          </span>
        </div>

        {shirtNum && (
          <div
            style={{
              background: 'rgba(229, 226, 225, 0.12)',
              border: '1px solid rgba(229, 226, 225, 0.24)',
              borderRadius: 10,
              padding: '3px 8px',
              color: BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.DATA,
              fontSize: 15,
              fontWeight: 700,
            }}
          >
            #{shirtNum}
          </div>
        )}
      </div>

      {/* Winner Badge Notification (Top-Right Stamp) */}
      {isDecided && isWinner && (
        <div
          style={{
            position: 'absolute',
            top: -15,
            right: 18,
            background: BRAND_COLORS.DARK_EMERALD,
            color: BRAND_COLORS.CTA_INK,
            fontFamily: BRAND_FONTS.UI,
            fontWeight: 700,
            fontSize: 14,
            letterSpacing: '0.1em',
            padding: '5px 14px',
            borderRadius: 18,
            boxShadow: '0 6px 18px rgba(16, 185, 129, 0.55)',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            zIndex: 10,
            transform: `scale(${interpolate(decisionSpring, [0, 1], [0.6, 1])})`,
          }}
        >
          <span>✓</span>
          <span>{lang === 'es' ? 'GANADOR' : lang === 'pt' ? 'VENCEDOR' : 'WINNER'}</span>
        </div>
      )}

      {/* Player Portrait or Branded Club-Crest + Initials Fallback Badge */}
      <div
        style={{
          width: 170,
          height: 164,
          position: 'relative',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          margin: '2px 0',
        }}
      >
        {/* Glow halo behind player cutout */}
        <div
          style={{
            position: 'absolute',
            width: 148,
            height: 148,
            borderRadius: '50%',
            background:
              isDecided && isWinner
                ? 'radial-gradient(circle, rgba(16, 185, 129, 0.30) 0%, transparent 68%)'
                : 'radial-gradient(circle, rgba(248, 250, 252, 0.13) 0%, transparent 68%)',
          }}
        />

        {showPortrait ? (
          <Img
            src={portraitSrc}
            maxRetries={1}
            onError={() => setFailedPortraitSrc(portraitSrc)}
            style={{
              maxHeight: 162,
              maxWidth: 168,
              objectFit: 'contain',
              zIndex: 1,
              filter: 'drop-shadow(0 10px 16px rgba(0,0,0,0.65))',
            }}
          />
        ) : (
          <div
            data-testid="portrait-fallback-badge"
            style={{
              width: 152,
              height: 152,
              borderRadius: 24,
              background:
                'linear-gradient(145deg, rgba(30, 41, 59, 0.96) 0%, rgba(15, 23, 42, 0.96) 100%)',
              border:
                isDecided && isWinner
                  ? `2px solid ${BRAND_COLORS.DARK_EMERALD}`
                  : '2px solid rgba(16, 185, 129, 0.42)',
              boxShadow:
                '0 10px 24px rgba(2, 6, 23, 0.65), inset 0 0 18px rgba(16, 185, 129, 0.14)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              gap: 4,
              zIndex: 1,
              overflow: 'hidden',
            }}
          >
            {/* Watermark club crest behind initials */}
            <Img
              src={crestSrc}
              style={{
                position: 'absolute',
                width: 112,
                height: 112,
                objectFit: 'contain',
                opacity: 0.16,
                pointerEvents: 'none',
              }}
            />

            {/* Foreground club crest */}
            <Img
              src={crestSrc}
              style={{
                width: 44,
                height: 44,
                objectFit: 'contain',
                zIndex: 2,
                filter: 'drop-shadow(0 3px 8px rgba(0,0,0,0.7))',
              }}
            />

            {/* Uppercase player initials monogram */}
            <div
              style={{
                color: BRAND_COLORS.TEXT_CRISP,
                fontFamily: BRAND_FONTS.HEADLINE,
                fontSize: 42,
                fontWeight: 800,
                lineHeight: 1,
                letterSpacing: '0.06em',
                textShadow: '0 3px 12px rgba(0, 0, 0, 0.85)',
                zIndex: 2,
              }}
            >
              {initials}
            </div>

            {/* Shirt number pill inside badge */}
            {shirtNum && (
              <div
                style={{
                  background: 'rgba(16, 185, 129, 0.16)',
                  border: `1px solid ${BRAND_COLORS.DARK_EMERALD}`,
                  borderRadius: 10,
                  padding: '2px 8px',
                  color: BRAND_COLORS.DARK_EMERALD,
                  fontFamily: BRAND_FONTS.DATA,
                  fontSize: 13,
                  fontWeight: 700,
                  letterSpacing: '0.04em',
                  zIndex: 2,
                }}
              >
                #{shirtNum}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Player Name & Info */}
      <div
        style={{
          width: '100%',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          gap: 3,
        }}
      >
        <div
          style={{
            color: BRAND_COLORS.TEXT_CRISP,
            fontFamily: BRAND_FONTS.HEADLINE,
            fontSize: 24,
            fontWeight: 800,
            letterSpacing: '0.03em',
            textTransform: 'uppercase',
            textShadow: '0 2px 10px rgba(0, 0, 0, 0.8)',
            lineHeight: 1.1,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {name}
        </div>

        <div
          style={{
            color: BRAND_COLORS.MUTED_SLATE,
            fontFamily: BRAND_FONTS.DATA,
            fontSize: 14,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 5,
          }}
        >
          <span>{flag}</span>
          <span>{position}</span>
          {ageLabel && <span>• {ageLabel}</span>}
        </div>
      </div>

      {/* Stat Pill at Bottom */}
      <div
        style={{
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 5,
        }}
      >
        <div
          style={{
            width: '100%',
            background:
              isDecided && isWinner
                ? 'linear-gradient(90deg, rgba(16, 185, 129, 0.25) 0%, rgba(16, 185, 129, 0.14) 100%)'
                : 'rgba(15, 23, 42, 0.65)',
            border:
              isDecided && isWinner
                ? `1px solid ${BRAND_COLORS.DARK_EMERALD}`
                : '1px solid rgba(148, 163, 184, 0.20)',
            borderRadius: 14,
            padding: '8px 12px',
            boxSizing: 'border-box',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span
            style={{
              color: isDecided && isWinner ? BRAND_COLORS.TEXT_CRISP : BRAND_COLORS.MUTED_SLATE,
              fontFamily: BRAND_FONTS.UI,
              fontSize: 12,
              fontWeight: 700,
              textTransform: 'uppercase',
            }}
          >
            {criterion ||
              (lang === 'es' ? 'Valor Máximo' : lang === 'pt' ? 'Valor Máximo' : 'Career Peak')}
          </span>
          <span
            style={{
              color: isDecided && isWinner ? BRAND_COLORS.DARK_EMERALD : BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.DATA,
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: '0.02em',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {formattedStat}
          </span>
        </div>

        {/* Stat Margin Indicator (e.g. +€40M peak value) */}
        {isDecided && isWinner && statMargin && (
          <div
            style={{
              background: BRAND_COLORS.DARK_EMERALD,
              color: BRAND_COLORS.CTA_INK,
              fontFamily: BRAND_FONTS.UI,
              borderRadius: 10,
              padding: '3px 10px',
              fontSize: 12,
              fontWeight: 700,
              boxShadow: '0 4px 12px rgba(16, 185, 129, 0.45)',
              transform: `scale(${interpolate(decisionSpring, [0, 1], [0.8, 1])})`,
            }}
          >
            {statMargin}
          </div>
        )}
      </div>
    </div>
  );
};
