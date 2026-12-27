import React from 'react';
import { interpolate, useCurrentFrame } from 'remotion';
import { BRAND_COLORS, SAFE_ZONE } from '../theme';

export const BackgroundLayer: React.FC = () => {
  const frame = useCurrentFrame();

  // Subtle swaying floodlight sweeps
  const sweepLeft = interpolate(Math.sin(frame / 45), [-1, 1], [-20, 20]);
  const sweepRight = interpolate(Math.cos(frame / 50), [-1, 1], [-25, 15]);
  const lightPulse = interpolate(Math.sin(frame / 20), [-1, 1], [0.7, 0.95]);

  return (
    <div
      style={{
        position: 'absolute',
        width: SAFE_ZONE.FRAME_WIDTH,
        height: SAFE_ZONE.FRAME_HEIGHT,
        overflow: 'hidden',
        backgroundColor: BRAND_COLORS.DEEP_SLATE,
        zIndex: 10,
      }}
    >
      {/* Deep atmospheric gradient */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(ellipse 900px 1200px at 50% 20%, ${BRAND_COLORS.SLATE_CARD} 0%, ${BRAND_COLORS.DEEP_SLATE} 60%, ${BRAND_COLORS.CTA_INK} 100%)`,
        }}
      />

      {/* Stadium Floodlight Cones (Left & Right) */}
      <div
        style={{
          position: 'absolute',
          top: -100,
          left: -150,
          width: 600,
          height: 1400,
          transform: `rotate(${25 + sweepLeft}deg)`,
          transformOrigin: 'top left',
          background:
            'radial-gradient(ellipse at top left, rgba(16, 185, 129, 0.14) 0%, rgba(16, 185, 129, 0.03) 42%, transparent 72%)',
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'absolute',
          top: -100,
          right: -150,
          width: 600,
          height: 1400,
          transform: `rotate(${-25 + sweepRight}deg)`,
          transformOrigin: 'top right',
          background:
            'radial-gradient(ellipse at top right, rgba(16, 185, 129, 0.12) 0%, rgba(16, 185, 129, 0.03) 42%, transparent 72%)',
          pointerEvents: 'none',
        }}
      />

      {/* Central High-Intensity Floodlight Aura */}
      <div
        style={{
          position: 'absolute',
          top: 80,
          left: '50%',
          transform: 'translateX(-50%)',
          width: 800,
          height: 400,
          background: `radial-gradient(circle, rgba(16, 185, 129, ${0.12 * lightPulse}) 0%, transparent 68%)`,
          pointerEvents: 'none',
        }}
      />

      {/* Pitch / Grass Horizon at Bottom */}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: 650,
          background:
            'linear-gradient(180deg, rgba(15, 23, 42, 0) 0%, rgba(6, 78, 59, 0.45) 40%, rgba(15, 23, 42, 0.96) 100%)',
          borderTop: '1px solid rgba(16, 185, 129, 0.18)',
        }}
      >
        {/* Subtle pitch pattern stripes */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            opacity: 0.12,
            background:
              'repeating-linear-gradient(90deg, #065f46 0px, #065f46 120px, #059669 120px, #059669 240px)',
            transform: 'perspective(600px) rotateX(45deg) scale(1.4)',
            transformOrigin: 'bottom center',
          }}
        />

        {/* Center Spot Light Circle */}
        <div
          style={{
            position: 'absolute',
            bottom: 60,
            left: '50%',
            transform: 'translateX(-50%) scaleX(2.2)',
            width: 320,
            height: 120,
            borderRadius: '50%',
            background: 'radial-gradient(circle, rgba(16, 185, 129, 0.16) 0%, transparent 68%)',
          }}
        />
      </div>

      {/* Full Vignette Darkening on Edges */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(circle at 50% 45%, transparent 45%, rgba(15, 23, 42, 0.85) 90%, ${BRAND_COLORS.DEEP_SLATE} 100%)`,
          pointerEvents: 'none',
        }}
      />
    </div>
  );
};
