import React from "react";
import { interpolate, useCurrentFrame } from "remotion";

export const BackgroundLayer: React.FC = () => {
  const frame = useCurrentFrame();

  // Subtle swaying floodlight sweeps
  const sweepLeft = interpolate(
    Math.sin(frame / 45),
    [-1, 1],
    [-20, 20]
  );
  const sweepRight = interpolate(
    Math.cos(frame / 50),
    [-1, 1],
    [-25, 15]
  );
  const lightPulse = interpolate(
    Math.sin(frame / 20),
    [-1, 1],
    [0.7, 0.95]
  );

  return (
    <div
      style={{
        position: "absolute",
        width: 1080,
        height: 1920,
        overflow: "hidden",
        backgroundColor: "#070A10",
        zIndex: 10
      }}
    >
      {/* Deep atmospheric gradient */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "radial-gradient(ellipse 900px 1200px at 50% 20%, #101c38 0%, #080d1a 55%, #04060b 100%)"
        }}
      />

      {/* Stadium Floodlight Cones (Left & Right) */}
      <div
        style={{
          position: "absolute",
          top: -100,
          left: -150,
          width: 600,
          height: 1400,
          transform: `rotate(${25 + sweepLeft}deg)`,
          transformOrigin: "top left",
          background:
            "radial-gradient(ellipse at top left, rgba(64, 150, 255, 0.22) 0%, rgba(64, 150, 255, 0.04) 45%, transparent 75%)",
          filter: "blur(35px)",
          pointerEvents: "none"
        }}
      />
      <div
        style={{
          position: "absolute",
          top: -100,
          right: -150,
          width: 600,
          height: 1400,
          transform: `rotate(${-25 + sweepRight}deg)`,
          transformOrigin: "top right",
          background:
            "radial-gradient(ellipse at top right, rgba(0, 255, 180, 0.18) 0%, rgba(0, 255, 180, 0.03) 45%, transparent 75%)",
          filter: "blur(35px)",
          pointerEvents: "none"
        }}
      />

      {/* Central High-Intensity Floodlight Aura */}
      <div
        style={{
          position: "absolute",
          top: 80,
          left: "50%",
          transform: "translateX(-50%)",
          width: 800,
          height: 400,
          background: `radial-gradient(circle, rgba(100, 180, 255, ${0.15 * lightPulse}) 0%, transparent 70%)`,
          filter: "blur(40px)",
          pointerEvents: "none"
        }}
      />

      {/* Pitch / Grass Horizon at Bottom */}
      <div
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          height: 650,
          background:
            "linear-gradient(180deg, rgba(8, 28, 18, 0) 0%, rgba(10, 42, 26, 0.55) 40%, rgba(7, 24, 15, 0.95) 100%)",
          borderTop: "1px solid rgba(57, 255, 20, 0.12)"
        }}
      >
        {/* Subtle pitch pattern stripes */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            opacity: 0.12,
            background:
              "repeating-linear-gradient(90deg, #1b5e20 0px, #1b5e20 120px, #2e7d32 120px, #2e7d32 240px)",
            transform: "perspective(600px) rotateX(45deg) scale(1.4)",
            transformOrigin: "bottom center"
          }}
        />

        {/* Center Spot Light Circle */}
        <div
          style={{
            position: "absolute",
            bottom: 60,
            left: "50%",
            transform: "translateX(-50%) scaleX(2.2)",
            width: 320,
            height: 120,
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(57, 255, 20, 0.18) 0%, transparent 70%)",
            filter: "blur(20px)"
          }}
        />
      </div>

      {/* Full Vignette Darkening on Edges */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "radial-gradient(circle at 50% 45%, transparent 45%, rgba(4, 7, 12, 0.85) 90%, #030508 100%)",
          pointerEvents: "none"
        }}
      />
    </div>
  );
};
