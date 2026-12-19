import React from 'react';
import { Img, interpolate, spring, staticFile, useVideoConfig } from 'remotion';
import { DecisionSide, PlayerCard, getPlayerFormattedValue, getPlayerName } from '../types';

interface ComparisonCardProps {
  player: PlayerCard;
  side: DecisionSide;
  isDecided: boolean;
  isWinner: boolean;
  statMargin?: string;
  criterion?: string;
  localFrame: number;
  decisionOffsetFrames?: number;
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
      ? interpolate(decisionSpring, [0, 1], [1, 1.05])
      : interpolate(decisionSpring, [0, 1], [1, 0.94])
    : 1;

  const cardOpacity =
    isDecided && !isWinner ? interpolate(decisionSpring, [0, 1], [1, 0.25]) : entryOpacity;

  const filterStyle =
    isDecided && !isWinner ? `grayscale(${interpolate(decisionSpring, [0, 1], [0, 65])}%)` : 'none';

  const name = getPlayerName(player);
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
  const position = player.position || 'Player';

  return (
    <div
      style={{
        width: 470,
        height: 640,
        position: 'relative',
        opacity: cardOpacity,
        transform: `translateY(${translateY}px) scale(${scale})`,
        transformOrigin: side === 'left' ? 'center right' : 'center left',
        filter: filterStyle,
        borderRadius: 28,
        padding: '24px 20px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        boxSizing: 'border-box',
        background: isDecided && isWinner ? 'rgba(16, 32, 24, 0.88)' : 'rgba(16, 22, 36, 0.76)',
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        border: isDecided && isWinner ? '3px solid #39FF14' : '2px solid rgba(255, 255, 255, 0.16)',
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
              color: '#E2E8F0',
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
              background: 'rgba(255, 255, 255, 0.14)',
              border: '1px solid rgba(255, 255, 255, 0.25)',
              borderRadius: 12,
              padding: '4px 10px',
              color: '#FFFFFF',
              fontSize: 18,
              fontWeight: 800,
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
            background: '#39FF14',
            color: '#051105',
            fontWeight: 900,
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
          <span>WINNER</span>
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
                ? 'radial-gradient(circle, rgba(57, 255, 20, 0.35) 0%, transparent 70%)'
                : 'radial-gradient(circle, rgba(255, 255, 255, 0.15) 0%, transparent 70%)',
            filter: 'blur(20px)',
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
            color: '#FFFFFF',
            fontSize: 26,
            fontWeight: 900,
            letterSpacing: '0.02em',
            textTransform: 'uppercase',
            textShadow: '0 2px 10px rgba(0, 0, 0, 0.8)',
            lineHeight: 1.15,
          }}
        >
          {name}
        </div>

        <div
          style={{
            color: '#94A3B8',
            fontSize: 16,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
          }}
        >
          <span>{flag}</span>
          <span>{position}</span>
          {player.ageAtMatch && <span>• {player.ageAtMatch}y</span>}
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
                : 'rgba(255, 255, 255, 0.08)',
            border:
              isDecided && isWinner ? '1px solid #39FF14' : '1px solid rgba(255, 255, 255, 0.18)',
            borderRadius: 16,
            padding: '10px 14px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span
            style={{
              color: isDecided && isWinner ? '#A7F3D0' : '#CBD5E1',
              fontSize: 14,
              fontWeight: 700,
              textTransform: 'uppercase',
            }}
          >
            {criterion || 'Career Peak'}
          </span>
          <span
            style={{
              color: isDecided && isWinner ? '#39FF14' : '#FFD700',
              fontSize: 22,
              fontWeight: 900,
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
              background: '#39FF14',
              color: '#000000',
              borderRadius: 10,
              padding: '4px 12px',
              fontSize: 14,
              fontWeight: 800,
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
