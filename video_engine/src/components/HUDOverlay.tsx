import React from 'react';
import { Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Club } from '../types';
import { BRAND_COLORS, BRAND_FONTS, SAFE_ZONE } from '../theme';

interface HUDOverlayProps {
  title: string;
  subtitle?: string;
  homeClub: Club;
  awayClub: Club;
  currentRoundIndex: number;
  totalRounds?: number;
  currentRoundLabel?: string;
  homeWins?: number;
  awayWins?: number;
}

export const HUDOverlay: React.FC<HUDOverlayProps> = ({
  title,
  subtitle,
  homeClub,
  awayClub,
  currentRoundIndex,
  totalRounds = 8,
  currentRoundLabel,
  homeWins = 0,
  awayWins = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Subtle pulsing glow for active round dot
  const pulse = interpolate(Math.sin((frame / fps) * 6), [-1, 1], [0.9, 1.25]);

  const homeCrest = homeClub.crest_path || 'assets/badges/real_madrid.png';
  const awayCrest = awayClub.crest_path || 'assets/badges/real_madrid.png';
  const homeCrestSrc = homeCrest.startsWith('http') ? homeCrest : staticFile(homeCrest);
  const awayCrestSrc = awayCrest.startsWith('http') ? awayCrest : staticFile(awayCrest);

  return (
    <div
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: SAFE_ZONE.FRAME_WIDTH,
        paddingTop: SAFE_ZONE.SAFE_TOP,
        paddingRight: SAFE_ZONE.SAFE_LEFT,
        paddingBottom: 12,
        paddingLeft: SAFE_ZONE.SAFE_LEFT,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        zIndex: 40,
        background:
          'linear-gradient(180deg, rgba(15, 23, 42, 0.96) 0%, rgba(30, 41, 59, 0.86) 80%, transparent 100%)',
        boxSizing: 'border-box',
      }}
    >
      {/* Top Row: Category Pill + Live H2H Scoreboard */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 14,
          marginBottom: 8,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            background: 'rgba(30, 41, 59, 0.92)',
            border: '1px solid rgba(16, 185, 129, 0.45)',
            borderRadius: 24,
            padding: '5px 16px',
          }}
        >
          <span style={{ fontSize: 12, color: BRAND_COLORS.DARK_EMERALD }}>●</span>
          <span
            style={{
              color: BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.UI,
              fontSize: 14,
              fontWeight: 700,
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
            }}
          >
            PLAYMAKER
          </span>
        </div>

        {/* Live Running H2H Scoreboard */}
        <div
          data-testid="hud-h2h-scoreboard"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            background: 'rgba(30, 41, 59, 0.95)',
            border: '1.5px solid rgba(16, 185, 129, 0.55)',
            borderRadius: 24,
            padding: '4px 16px',
            boxShadow: '0 4px 16px rgba(2, 6, 23, 0.55)',
          }}
        >
          <Img
            src={homeCrestSrc}
            style={{
              width: 28,
              height: 28,
              objectFit: 'contain',
            }}
          />
          <span
            style={{
              color: homeWins > awayWins ? BRAND_COLORS.DARK_EMERALD : BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.DATA,
              fontSize: 22,
              fontWeight: 700,
              minWidth: 16,
              textAlign: 'center',
            }}
          >
            {homeWins}
          </span>
          <span
            style={{
              color: BRAND_COLORS.MUTED_SLATE,
              fontFamily: BRAND_FONTS.DATA,
              fontSize: 18,
              fontWeight: 700,
            }}
          >
            -
          </span>
          <span
            style={{
              color: awayWins > homeWins ? BRAND_COLORS.DARK_EMERALD : BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.DATA,
              fontSize: 22,
              fontWeight: 700,
              minWidth: 16,
              textAlign: 'center',
            }}
          >
            {awayWins}
          </span>
          <Img
            src={awayCrestSrc}
            style={{
              width: 28,
              height: 28,
              objectFit: 'contain',
            }}
          />
        </div>
      </div>

      {/* Matchup Header with Crests */}
      <div
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          marginBottom: 6,
        }}
      >
        <Img
          src={homeCrestSrc}
          style={{
            width: 48,
            height: 48,
            objectFit: 'contain',
            filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.6))',
          }}
        />

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            maxWidth: 720,
          }}
        >
          <div
            style={{
              color: BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.HEADLINE,
              fontStyle: 'italic',
              fontSize: 34,
              fontWeight: 800,
              letterSpacing: '0.04em',
              textAlign: 'center',
              textTransform: 'uppercase',
              textShadow: '0 4px 16px rgba(0, 0, 0, 0.9)',
              lineHeight: 1.12,
            }}
          >
            {title}
          </div>

          {subtitle && (
            <div
              style={{
                color: BRAND_COLORS.MUTED_SLATE,
                fontFamily: BRAND_FONTS.DATA,
                fontSize: 16,
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                marginTop: 2,
              }}
            >
              {subtitle}
            </div>
          )}
        </div>

        <Img
          src={awayCrestSrc}
          style={{
            width: 48,
            height: 48,
            objectFit: 'contain',
            filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.6))',
          }}
        />
      </div>

      {/* Round Progress Tracker Dots */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          marginTop: 4,
          marginBottom: 6,
        }}
      >
        {Array.from({ length: totalRounds }).map((_, idx) => {
          const roundNum = idx + 1;
          const isCompleted = roundNum < currentRoundIndex;
          const isActive = roundNum === currentRoundIndex;

          return (
            <div
              key={idx}
              style={{
                width: isActive ? 24 : 13,
                height: 13,
                borderRadius: 7,
                background: isActive
                  ? BRAND_COLORS.DARK_EMERALD
                  : isCompleted
                    ? 'rgba(16, 185, 129, 0.6)'
                    : 'rgba(248, 250, 252, 0.22)',
                boxShadow: isActive ? `0 0 14px rgba(16, 185, 129, 0.85)` : 'none',
                transform: isActive ? `scale(${pulse})` : 'scale(1)',
              }}
            />
          );
        })}
      </div>

      {/* Current Round Category Pill */}
      {currentRoundLabel && (
        <div
          style={{
            background: 'rgba(30, 41, 59, 0.92)',
            border: '1px solid rgba(16, 185, 129, 0.45)',
            borderRadius: 14,
            padding: '4px 18px',
            color: BRAND_COLORS.DARK_EMERALD,
            fontFamily: BRAND_FONTS.UI,
            fontSize: 15,
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
          }}
        >
          {currentRoundLabel}
        </div>
      )}
    </div>
  );
};
