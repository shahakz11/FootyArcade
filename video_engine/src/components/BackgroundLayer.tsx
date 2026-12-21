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
        backgroundColor: BRAND_COLORS.PITCH_BLACK,
        zIndex: 10,
      }}
    >
      {/* Deep atmospheric gradient */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(ellipse 900px 1200px at 50% 20%, ${BRAND_COLORS.DEEP_CHARCOAL} 0%, ${BRAND_COLORS.PITCH_BLACK} 60%, #090909 100%)`,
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
            'radial-gradient(ellipse at top left, rgba(57, 255, 20, 0.16) 0%, rgba(57, 255, 20, 0.03) 45%, transparent 75%)',
          filter: 'blur(35px)',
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
            'radial-gradient(ellipse at top right, rgba(57, 255, 20, 0.14) 0%, rgba(57, 255, 20, 0.03) 45%, transparent 75%)',
          filter: 'blur(35px)',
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
          background: `radial-gradient(circle, rgba(57, 255, 20, ${0.12 * lightPulse}) 0%, transparent 70%)`,
          filter: 'blur(40px)',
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
            'linear-gradient(180deg, rgba(14, 14, 14, 0) 0%, rgba(19, 32, 19, 0.55) 40%, rgba(14, 14, 14, 0.96) 100%)',
          borderTop: '1px solid rgba(57, 255, 20, 0.16)',
        }}
      >
        {/* Subtle pitch pattern stripes */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            opacity: 0.12,
            background:
              'repeating-linear-gradient(90deg, #1b5e20 0px, #1b5e20 120px, #2e7d32 120px, #2e7d32 240px)',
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
            background: 'radial-gradient(circle, rgba(57, 255, 20, 0.18) 0%, transparent 70%)',
            filter: 'blur(20px)',
          }}
        />
      </div>

      {/* Full Vignette Darkening on Edges */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(circle at 50% 45%, transparent 45%, rgba(14, 14, 14, 0.85) 90%, ${BRAND_COLORS.PITCH_BLACK} 100%)`,
          pointerEvents: 'none',
        }}
      />
    </div>
  );
};
