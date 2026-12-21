import React from 'react';
import { Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Club, getClubCrest } from '../types';
import { BRAND_COLORS, BRAND_FONTS, SAFE_ZONE } from '../theme';

interface HUDOverlayProps {
  title: string;
  subtitle?: string;
  homeClub: Club;
  awayClub: Club;
  currentRoundIndex: number;
  totalRounds?: number;
  currentRoundLabel?: string;
}

export const HUDOverlay: React.FC<HUDOverlayProps> = ({
  title,
  subtitle,
  homeClub,
  awayClub,
  currentRoundIndex,
  totalRounds = 11,
  currentRoundLabel,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Subtle pulsing glow for active round dot
  const pulse = interpolate(Math.sin((frame / fps) * 6), [-1, 1], [0.9, 1.25]);

  const homeCrest = getClubCrest(homeClub);
  const awayCrest = getClubCrest(awayClub);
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
        paddingBottom: 20,
        paddingLeft: SAFE_ZONE.SAFE_LEFT,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        zIndex: 40,
        background:
          'linear-gradient(180deg, rgba(14, 14, 14, 0.96) 0%, rgba(19, 19, 19, 0.86) 80%, transparent 100%)',
        boxSizing: 'border-box',
      }}
    >
      {/* Category Pill */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          background: 'rgba(19, 19, 19, 0.92)',
          border: '1px solid rgba(57, 255, 20, 0.45)',
          borderRadius: 24,
          padding: '6px 20px',
          marginBottom: 12,
          backdropFilter: 'blur(10px)',
        }}
      >
        <span style={{ fontSize: 14, color: BRAND_COLORS.PITCH_NEON }}>●</span>
        <span
          style={{
            color: BRAND_COLORS.TEXT_CRISP,
            fontFamily: BRAND_FONTS.UI,
            fontSize: 15,
            fontWeight: 700,
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
          }}
        >
          PLAYMAKER
        </span>
      </div>

      {/* Matchup Header with Crests */}
      <div
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 20,
          marginBottom: 8,
        }}
      >
        <Img
          src={homeCrestSrc}
          style={{
            width: 58,
            height: 58,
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
              fontSize: 38,
              fontWeight: 400,
              letterSpacing: '0.04em',
              textAlign: 'center',
              textTransform: 'uppercase',
              textShadow: '0 4px 16px rgba(0, 0, 0, 0.9)',
              lineHeight: 1.15,
            }}
          >
            {title}
          </div>

          {subtitle && (
            <div
              style={{
                color: BRAND_COLORS.MUTED_SLATE,
                fontFamily: BRAND_FONTS.DATA,
                fontSize: 18,
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                marginTop: 4,
              }}
            >
              {subtitle}
            </div>
          )}
        </div>

        <Img
          src={awayCrestSrc}
          style={{
            width: 58,
            height: 58,
            objectFit: 'contain',
            filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.6))',
          }}
        />
      </div>

      {/* 11-Round Progress Tracker Dots */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginTop: 10,
          marginBottom: 10,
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
                width: isActive ? 28 : 16,
                height: 16,
                borderRadius: 8,
                background: isActive
                  ? BRAND_COLORS.PITCH_NEON
                  : isCompleted
                    ? 'rgba(57, 255, 20, 0.6)'
                    : 'rgba(229, 226, 225, 0.22)',
                boxShadow: isActive ? `0 0 16px rgba(57, 255, 20, 0.9)` : 'none',
                transform: isActive ? `scale(${pulse})` : 'scale(1)',
                transition: 'all 0.2s ease',
              }}
            />
          );
        })}
      </div>

      {/* Current Round Category Pill */}
      {currentRoundLabel && (
        <div
          style={{
            background: 'rgba(19, 19, 19, 0.9)',
            border: '1px solid rgba(57, 255, 20, 0.45)',
            borderRadius: 16,
            padding: '6px 20px',
            color: BRAND_COLORS.PITCH_NEON,
            fontFamily: BRAND_FONTS.UI,
            fontSize: 16,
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
