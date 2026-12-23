import React from 'react';
import { Img, interpolate, spring, staticFile, useVideoConfig } from 'remotion';
import {
  DecisionSide,
  PlayerCard,
  formatPlayerAge,
  getPlayerFormattedValue,
  getPlayerName,
  getPlayerPosition,
} from '../types';
import { BRAND_COLORS, BRAND_FONTS } from '../theme';

export const COMPARISON_CARD_WIDTH = 400;
export const WINNER_SCALE = 1.05;
export const LOSER_SCALE = 0.94;

interface ComparisonCardProps {
  player: PlayerCard;
  side: DecisionSide;
  isDecided: boolean;
  isWinner: boolean;
  statMargin?: string;
  criterion?: string;
  localFrame: number;
  decisionOffsetFrames?: number;
  lang?: 'en' | 'es';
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

  const resolvedDecisionOffsetFrames = decisionOffsetFrames ?? Math.round(1.2 * fps);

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

  const name = getPlayerName(player, lang);
  const formattedStat = getPlayerFormattedValue(player);
  const crestPath = player.clubCrest || player.crestPath || player.crest_path || '';
  const crestSrc = crestPath.startsWith('http')
    ? crestPath
    : staticFile(crestPath || 'assets/badges/real_madrid.png');

  const rawImageUrl = (player.imageUrl || player.image_url || '').trim();
  const portraitSrc = rawImageUrl
    ? rawImageUrl.startsWith('http://') ||
      rawImageUrl.startsWith('https://') ||
      rawImageUrl.startsWith('data:')
      ? rawImageUrl
      : staticFile(rawImageUrl.replace(/^\/+/, ''))
    : '';
  const showPortrait = Boolean(portraitSrc) && failedPortraitSrc !== portraitSrc;
  const shirtNum = player.shirtNumber ?? player.shirt_number;
  const flag = player.flag || '⚽';
  const position = getPlayerPosition(player, lang);
  const ageLabel = formatPlayerAge(player.ageAtMatch ?? player.age_at_match, lang);

  return (
    <div
      style={{
        width: COMPARISON_CARD_WIDTH,
        height: 620,
        position: 'relative',
        opacity: cardOpacity,
        transform: `translateY(${translateY}px) scale(${scale})`,
        transformOrigin: side === 'left' ? 'center left' : 'center right',
        filter: filterStyle,
        borderRadius: 28,
        padding: '24px 20px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        boxSizing: 'border-box',
        background: isDecided && isWinner ? 'rgba(19, 30, 19, 0.94)' : 'rgba(19, 19, 19, 0.90)',
        border:
          isDecided && isWinner
            ? `3px solid ${BRAND_COLORS.PITCH_NEON}`
            : '2px solid rgba(229, 226, 225, 0.16)',
        boxShadow:
          isDecided && isWinner
            ? '0 0 45px rgba(57, 255, 20, 0.75), inset 0 0 20px rgba(57, 255, 20, 0.35)'
            : '0 20px 50px rgba(0, 0, 0, 0.55)',
        transition: 'border 0.2s ease, box-shadow 0.2s ease',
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Img
            src={crestSrc}
            style={{
              width: 54,
              height: 54,
              objectFit: 'contain',
              filter: 'drop-shadow(0 4px 8px rgba(0,0,0,0.5))',
            }}
          />
          <span
            style={{
              color: BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.UI,
              fontSize: 16,
              fontWeight: 700,
              letterSpacing: '0.05em',
              maxWidth: 160,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {player.clubName || player.club_name || ''}
          </span>
        </div>

        {shirtNum && (
          <div
            style={{
              background: 'rgba(229, 226, 225, 0.12)',
              border: '1px solid rgba(229, 226, 225, 0.24)',
              borderRadius: 12,
              padding: '4px 10px',
              color: BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.DATA,
              fontSize: 18,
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
            top: -16,
            right: 20,
            background: BRAND_COLORS.PITCH_NEON,
            color: BRAND_COLORS.PITCH_BLACK,
            fontFamily: BRAND_FONTS.UI,
            fontWeight: 700,
            fontSize: 16,
            letterSpacing: '0.1em',
            padding: '6px 16px',
            borderRadius: 20,
            boxShadow: '0 6px 20px rgba(57, 255, 20, 0.7)',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            zIndex: 10,
            transform: `scale(${interpolate(decisionSpring, [0, 1], [0.6, 1])})`,
          }}
        >
          <span>✓</span>
          <span>{lang === 'es' ? 'GANADOR' : 'WINNER'}</span>
        </div>
      )}

      {/* Player Portrait */}
      <div
        style={{
          width: 220,
          height: 240,
          position: 'relative',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'flex-end',
          margin: '8px 0',
        }}
      >
        {/* Glow halo behind player cutout */}
        <div
          style={{
            position: 'absolute',
            width: 180,
            height: 180,
            borderRadius: '50%',
            background:
              isDecided && isWinner
                ? 'radial-gradient(circle, rgba(57, 255, 20, 0.30) 0%, transparent 68%)'
                : 'radial-gradient(circle, rgba(255, 255, 255, 0.13) 0%, transparent 68%)',
            top: 20,
          }}
        />

        {showPortrait ? (
          <Img
            src={portraitSrc}
            maxRetries={1}
            onError={() => setFailedPortraitSrc(portraitSrc)}
            style={{
              maxHeight: 240,
              maxWidth: 220,
              objectFit: 'contain',
              zIndex: 1,
              filter: 'drop-shadow(0 12px 20px rgba(0,0,0,0.65))',
            }}
          />
        ) : (
          <div
            style={{
              width: 170,
              height: 200,
              borderRadius: 20,
              background: 'rgba(255, 255, 255, 0.08)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 60,
            }}
          >
            👤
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
          gap: 4,
        }}
      >
        <div
          style={{
            color: BRAND_COLORS.TEXT_CRISP,
            fontFamily: BRAND_FONTS.HEADLINE,
            fontSize: 28,
            fontWeight: 400,
            letterSpacing: '0.03em',
            textTransform: 'uppercase',
            textShadow: '0 2px 10px rgba(0, 0, 0, 0.8)',
            lineHeight: 1.15,
          }}
        >
          {name}
        </div>

        <div
          style={{
            color: BRAND_COLORS.MUTED_SLATE,
            fontFamily: BRAND_FONTS.DATA,
            fontSize: 16,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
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
          gap: 6,
        }}
      >
        <div
          style={{
            width: '100%',
            background:
              isDecided && isWinner
                ? 'linear-gradient(90deg, rgba(57, 255, 20, 0.25) 0%, rgba(57, 255, 20, 0.15) 100%)'
                : 'rgba(14, 14, 14, 0.65)',
            border:
              isDecided && isWinner
                ? `1px solid ${BRAND_COLORS.PITCH_NEON}`
                : '1px solid rgba(229, 226, 225, 0.18)',
            borderRadius: 16,
            padding: '10px 14px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span
            style={{
              color: isDecided && isWinner ? BRAND_COLORS.TEXT_CRISP : BRAND_COLORS.MUTED_SLATE,
              fontFamily: BRAND_FONTS.UI,
              fontSize: 14,
              fontWeight: 700,
              textTransform: 'uppercase',
            }}
          >
            {criterion || (lang === 'es' ? 'Valor Máximo' : 'Career Peak')}
          </span>
          <span
            style={{
              color: isDecided && isWinner ? BRAND_COLORS.PITCH_NEON : BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.DATA,
              fontSize: 22,
              fontWeight: 700,
              letterSpacing: '0.02em',
            }}
          >
            {formattedStat}
          </span>
        </div>

        {/* Stat Margin Indicator (e.g. +€40M peak value) */}
        {isDecided && isWinner && statMargin && (
          <div
            style={{
              background: BRAND_COLORS.PITCH_NEON,
              color: BRAND_COLORS.PITCH_BLACK,
              fontFamily: BRAND_FONTS.UI,
              borderRadius: 10,
              padding: '4px 12px',
              fontSize: 14,
              fontWeight: 700,
              boxShadow: '0 4px 12px rgba(57, 255, 20, 0.5)',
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
