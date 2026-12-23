import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import {
  LineUpVideoPayload,
  Round,
  formatOutroCtaLabel,
  getAwayClub,
  getCaptions,
  getDecisionCriterion,
  getDecisionMargin,
  getDecisionSide,
  getHomeClub,
  getMusicTrack,
  getNarrationAudio,
  getOutroCta,
  getPlayerLeft,
  getPlayerRight,
  getRoundIndex,
  getRoundLabel,
  getRoundTimings,
  normalizeLang,
} from './types';
import { BackgroundLayer } from './components/BackgroundLayer';
import { AvatarLayer } from './components/AvatarLayer';
import { ComparisonCard } from './components/ComparisonCard';
import { HUDOverlay } from './components/HUDOverlay';
import { AudioMixer } from './components/AudioMixer';
import { BRAND_COLORS, BRAND_FONTS, SAFE_ZONE } from './theme';

export const LineMUpComposition: React.FC<LineUpVideoPayload> = (props) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const currentTimeSec = frame / fps;

  const lang = normalizeLang(props.lang);
  const isEs = lang === 'es';
  const homeClub = getHomeClub(props);
  const awayClub = getAwayClub(props);
  const outroCta = getOutroCta(props);
  const musicTrack = getMusicTrack(props);
  const narrationAudio = getNarrationAudio(props);
  const captions = getCaptions(props);
  const activeCaption = captions.find(
    (cue) => currentTimeSec >= cue.start && currentTimeSec < cue.end
  );
  const rounds = props.rounds || [];
  const firstRoundStartSec = rounds.length > 0 ? getRoundTimings(rounds[0], 2.0).startSec : 2.0;
  const lastRoundEndSec =
    rounds.length > 0
      ? getRoundTimings(rounds[rounds.length - 1], firstRoundStartSec).endSec
      : 30.8;
  const outroStartSec = outroCta.startSec ?? outroCta.start_sec ?? lastRoundEndSec;

  // Find active round without falling back to rounds[0] during timing gaps
  let currentRound: Round | undefined;
  let currentRoundIndex = 0;
  let isOutro = false;
  const isIntro = currentTimeSec < firstRoundStartSec && currentTimeSec < outroStartSec;

  if (currentTimeSec >= outroStartSec) {
    isOutro = true;
    currentRoundIndex = rounds.length;
  } else if (isIntro) {
    currentRoundIndex = rounds.length > 0 ? 1 : 0;
  } else {
    for (let i = 0; i < rounds.length; i++) {
      const r = rounds[i];
      const { startSec, endSec } = getRoundTimings(r);
      if (currentTimeSec >= startSec && currentTimeSec < endSec) {
        currentRound = r;
        currentRoundIndex = getRoundIndex(r);
        break;
      }
      if (currentTimeSec >= endSec) {
        currentRoundIndex = getRoundIndex(r);
      }
    }
  }

  // Active round timings and decision state
  const roundTimings = currentRound
    ? getRoundTimings(currentRound)
    : {
        startSec: firstRoundStartSec,
        decisionSec: firstRoundStartSec + 1.2,
        endSec: firstRoundStartSec + 3.6,
        durationSec: 3.6,
      };
  const roundLocalFrame = Math.max(0, frame - Math.round(roundTimings.startSec * fps));
  const decisionOffsetFrames = Math.max(
    0,
    Math.round((roundTimings.decisionSec - roundTimings.startSec) * fps)
  );
  const isDecided = Boolean(currentRound) && currentTimeSec >= roundTimings.decisionSec;

  const winningSide = currentRound ? getDecisionSide(currentRound.decision) : 'left';
  const statMargin = currentRound ? getDecisionMargin(currentRound.decision, lang) : '';
  const criterion = currentRound
    ? getDecisionCriterion(currentRound.decision, lang)
    : isEs
      ? 'Valor Máximo de Carrera'
      : 'Career Peak Value';

  const playerLeft = currentRound ? getPlayerLeft(currentRound) : {};
  const playerRight = currentRound ? getPlayerRight(currentRound) : {};

  // Intro animation
  const introSpring = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 100 },
  });

  // Outro animation
  const outroLocalFrame = Math.max(0, frame - Math.round(outroStartSec * fps));
  const outroSpring = spring({
    frame: outroLocalFrame,
    fps,
    config: { damping: 14, stiffness: 100 },
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: BRAND_COLORS.PITCH_BLACK,
        overflow: 'hidden',
        fontFamily: BRAND_FONTS.UI,
      }}
    >
      {/* Layer 1: Stadium Atmosphere (Z: 10) */}
      <BackgroundLayer />

      {/* Layer 2: Master Avatar Video Player (Z: 20) */}
      <AvatarLayer rounds={rounds} outroStartSec={outroStartSec} />

      {/* Layer 3: Dynamic Comparison Cards & Intro / Outro Modals (Z: 30) */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: SAFE_ZONE.FRAME_WIDTH,
          height: SAFE_ZONE.FRAME_HEIGHT,
          zIndex: 30,
          pointerEvents: 'none',
        }}
      >
        {/* Intro Hook Display */}
        {isIntro && (
          <div
            style={{
              position: 'absolute',
              top: 540,
              left: SAFE_ZONE.SAFE_LEFT,
              width: SAFE_ZONE.SAFE_RIGHT - SAFE_ZONE.SAFE_LEFT,
              background: 'rgba(19, 19, 19, 0.93)',
              border: '2px solid rgba(57, 255, 20, 0.45)',
              borderRadius: 32,
              padding: '40px 32px',
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              boxShadow: '0 25px 60px rgba(0, 0, 0, 0.7)',
              transform: `translateY(${interpolate(introSpring, [0, 1], [60, 0])}px) scale(${introSpring})`,
              opacity: introSpring,
            }}
          >
            <div
              style={{
                background: 'rgba(57, 255, 20, 0.18)',
                border: `1px solid ${BRAND_COLORS.PITCH_NEON}`,
                borderRadius: 16,
                padding: '8px 24px',
                color: BRAND_COLORS.PITCH_NEON,
                fontFamily: BRAND_FONTS.UI,
                fontSize: 18,
                fontWeight: 700,
                letterSpacing: '0.12em',
                textTransform: 'uppercase',
                marginBottom: 20,
              }}
            >
              {isEs
                ? `DUELO HISTÓRICO DE ${rounds.length} RONDAS`
                : `${rounds.length}-ROUND HISTORIC CLASH`}
            </div>

            <div
              style={{
                color: BRAND_COLORS.TEXT_CRISP,
                fontFamily: BRAND_FONTS.HEADLINE,
                fontStyle: 'italic',
                fontSize: 48,
                fontWeight: 400,
                lineHeight: 1.15,
                textTransform: 'uppercase',
                textShadow: '0 4px 20px rgba(0,0,0,0.8)',
                marginBottom: 16,
              }}
            >
              {isEs ? '¿QUIÉN TUVO EL MEJOR PRIME?' : 'WHO HAD THE HIGHER CAREER PEAK?'}
            </div>

            <div
              style={{
                color: BRAND_COLORS.TEXT_CRISP,
                fontFamily: BRAND_FONTS.UI,
                fontSize: 24,
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                background: 'rgba(14, 14, 14, 0.75)',
                padding: '8px 24px',
                borderRadius: 16,
                border: '1px solid rgba(229, 226, 225, 0.20)',
              }}
            >
              {isEs ? 'SI NO ESTÁS DE ACUERDO, COMENTA 👇' : 'IF YOU DISAGREE DROP A COMMENT 👇'}
            </div>
          </div>
        )}

        {/* 1-on-1 Active Round Cards */}
        {!isIntro && !isOutro && currentRound && (
          <div
            style={{
              position: 'absolute',
              top: 520,
              left: SAFE_ZONE.SAFE_LEFT,
              width: SAFE_ZONE.SAFE_RIGHT - SAFE_ZONE.SAFE_LEFT,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            {/* Left Card */}
            <ComparisonCard
              player={playerLeft}
              side="left"
              isDecided={isDecided}
              isWinner={winningSide === 'left'}
              statMargin={winningSide === 'left' ? statMargin : undefined}
              criterion={criterion}
              localFrame={roundLocalFrame}
              decisionOffsetFrames={decisionOffsetFrames}
              lang={lang}
            />

            {/* VS Badge in Center */}
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                transform: 'translate(-50%, -50%)',
                width: 70,
                height: 70,
                borderRadius: '50%',
                background: `linear-gradient(135deg, ${BRAND_COLORS.DEEP_CHARCOAL} 0%, ${BRAND_COLORS.PITCH_BLACK} 100%)`,
                border: `2px solid ${BRAND_COLORS.PITCH_NEON}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: BRAND_COLORS.PITCH_NEON,
                fontFamily: BRAND_FONTS.HEADLINE,
                fontSize: 24,
                fontWeight: 400,
                fontStyle: 'italic',
                boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
                zIndex: 25,
              }}
            >
              VS
            </div>

            {/* Right Card */}
            <ComparisonCard
              player={playerRight}
              side="right"
              isDecided={isDecided}
              isWinner={winningSide === 'right'}
              statMargin={winningSide === 'right' ? statMargin : undefined}
              criterion={criterion}
              localFrame={roundLocalFrame}
              decisionOffsetFrames={decisionOffsetFrames}
              lang={lang}
            />
          </div>
        )}

        {/* Outro CTA Display */}
        {isOutro && (
          <div
            style={{
              position: 'absolute',
              top: 540,
              left: SAFE_ZONE.SAFE_LEFT,
              width: SAFE_ZONE.SAFE_RIGHT - SAFE_ZONE.SAFE_LEFT,
              background: 'rgba(19, 19, 19, 0.94)',
              border: `3px solid ${BRAND_COLORS.PITCH_NEON}`,
              borderRadius: 36,
              padding: '48px 36px',
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              boxShadow: '0 0 50px rgba(57, 255, 20, 0.4), 0 30px 70px rgba(0, 0, 0, 0.8)',
              transform: `translateY(${interpolate(outroSpring, [0, 1], [80, 0])}px) scale(${outroSpring})`,
              opacity: outroSpring,
            }}
          >
            <div
              style={{
                background: '#39FF14',
                borderRadius: 16,
                padding: '8px 24px',
                color: '#0E0E0E',
                fontFamily: "'Space Grotesk', sans-serif",
                fontSize: 18,
                fontWeight: 900,
                letterSpacing: '0.12em',
                textTransform: 'uppercase',
                marginBottom: 20,
              }}
            >
              {(outroCta.badgeLabel || outroCta.badge_label || 'PLAYMAKER').replace(
                /PLAYMAKER\s+ARCADE/gi,
                'PLAYMAKER'
              )}
            </div>

            <div
              style={{
                color: '#E5E2E1',
                fontFamily: "'Anton', sans-serif",
                fontStyle: 'italic',
                fontSize: 48,
                fontWeight: 400,
                lineHeight: 1.15,
                letterSpacing: '0.03em',
                textTransform: 'uppercase',
                textShadow: '0 4px 20px rgba(0,0,0,0.8)',
                marginBottom: 16,
              }}
            >
              {outroCta.headline}
            </div>

            <div
              style={{
                color: '#A3A3A3',
                fontFamily: "'Archivo Narrow', sans-serif",
                fontSize: 24,
                fontWeight: 700,
                letterSpacing: '0.04em',
                marginBottom: 32,
              }}
            >
              {outroCta.subheadline}
            </div>

            {/* Glowing Action Button */}
            <div
              style={{
                background: '#39FF14',
                color: '#0E0E0E',
                borderRadius: 24,
                padding: '18px 36px',
                fontFamily: "'Space Grotesk', sans-serif",
                fontSize: 22,
                fontWeight: 900,
                letterSpacing: '0.05em',
                textTransform: 'uppercase',
                boxShadow: '0 8px 30px rgba(57, 255, 20, 0.55)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
                maxWidth: '100%',
              }}
            >
              <span>{formatOutroCtaLabel(outroCta.url, lang)}</span>
              <span>→</span>
            </div>
          </div>
        )}
      </div>

      {/* Layer 4: HUD & Gamification (Z: 40) */}
      <HUDOverlay
        title={props.title}
        subtitle={props.subtitle}
        homeClub={homeClub}
        awayClub={awayClub}
        currentRoundIndex={currentRoundIndex}
        totalRounds={rounds.length || 8}
        currentRoundLabel={
          !isIntro && !isOutro && currentRound ? getRoundLabel(currentRound, lang) : undefined
        }
      />

      {/* Layer 4.5: Safe-Zone Captions Overlay (Z: 45) */}
      {activeCaption && (
        <div
          style={{
            position: 'absolute',
            left: SAFE_ZONE.SAFE_LEFT + 12,
            width: SAFE_ZONE.SAFE_RIGHT - SAFE_ZONE.SAFE_LEFT - 24,
            bottom: SAFE_ZONE.FRAME_HEIGHT - SAFE_ZONE.SAFE_BOTTOM + 16,
            zIndex: 45,
            display: 'flex',
            justifyContent: 'center',
            pointerEvents: 'none',
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              maxWidth: '100%',
              background: 'rgba(14, 14, 14, 0.88)',
              border: '2px solid rgba(57, 255, 20, 0.55)',
              borderRadius: 20,
              padding: '14px 26px',
              color: BRAND_COLORS.TEXT_CRISP,
              fontFamily: BRAND_FONTS.UI,
              fontSize: 34,
              fontWeight: 700,
              lineHeight: 1.2,
              textAlign: 'center',
              letterSpacing: '0.02em',
              textShadow: '0 2px 10px rgba(0, 0, 0, 0.9)',
              boxShadow: '0 10px 30px rgba(0, 0, 0, 0.65)',
              overflowWrap: 'break-word',
              boxSizing: 'border-box',
            }}
          >
            {activeCaption.text}
          </div>
        </div>
      )}

      {/* Layer 5: Unified Audio Mix (Z: 50) */}
      <AudioMixer
        rounds={rounds}
        totalDurationFrames={durationInFrames}
        musicTrack={musicTrack}
        narrationAudio={narrationAudio}
      />
    </AbsoluteFill>
  );
};
