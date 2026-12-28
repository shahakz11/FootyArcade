import React from 'react';
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  DEFAULT_MUSIC_TRACK,
  LineUpVideoPayload,
  Round,
  formatOutroCtaLabel,
  getDecisionCriterion,
  getDecisionMargin,
  getOutroCta,
  getRoundLabel,
  normalizeLang,
} from './types';
import { BackgroundLayer } from './components/BackgroundLayer';
import { AvatarLayer } from './components/AvatarLayer';
import { ComparisonCard } from './components/ComparisonCard';
import { HUDOverlay } from './components/HUDOverlay';
import { AudioMixer } from './components/AudioMixer';
import { BRAND_COLORS, BRAND_FONTS, LAYOUT_ZONES, SAFE_ZONE } from './theme';

export const LineMUpComposition: React.FC<LineUpVideoPayload> = (props) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const currentTimeSec = frame / fps;

  const lang = normalizeLang(props.lang);
  const isEs = lang === 'es';
  const isPt = lang === 'pt';
  const homeClub = props.home_club || {
    name: 'Home Club',
    crest_path: 'assets/badges/real_madrid.png',
  };
  const awayClub = props.away_club || {
    name: 'Away Club',
    crest_path: 'assets/badges/real_madrid.png',
  };
  const homeCrestSrc = (homeClub.crest_path || 'assets/badges/real_madrid.png').startsWith('http')
    ? homeClub.crest_path
    : staticFile(homeClub.crest_path || 'assets/badges/real_madrid.png');
  const awayCrestSrc = (awayClub.crest_path || 'assets/badges/real_madrid.png').startsWith('http')
    ? awayClub.crest_path
    : staticFile(awayClub.crest_path || 'assets/badges/real_madrid.png');

  const outroCta = getOutroCta(props);
  const musicTrack = (props.music_track || '').trim().replace(/^\/+/, '') || DEFAULT_MUSIC_TRACK;
  const rounds = props.rounds || [];
  const firstRoundStartSec = rounds.length > 0 ? rounds[0].start_sec : 1.2;
  const lastRoundEndSec = rounds.length > 0 ? rounds[rounds.length - 1].end_sec : 20.4;
  const outroStartSec = outroCta.start_sec ?? lastRoundEndSec;

  // Running H2H tally incremented immediately as each round passes decision_sec
  let homeWins = 0;
  let awayWins = 0;
  for (let i = 0; i < rounds.length; i++) {
    const r = rounds[i];
    if (currentTimeSec >= r.decision_sec) {
      if (r.decision.selected_side === 'left') {
        homeWins += 1;
      } else if (r.decision.selected_side === 'right') {
        awayWins += 1;
      }
    }
  }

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
      if (currentTimeSec >= r.start_sec && currentTimeSec < r.end_sec) {
        currentRound = r;
        currentRoundIndex = r.round_index;
        break;
      }
      if (currentTimeSec >= r.end_sec) {
        currentRoundIndex = r.round_index;
      }
    }
  }

  // Active round timings and decision state
  const roundStartSec = currentRound ? currentRound.start_sec : firstRoundStartSec;
  const roundDecisionSec = currentRound ? currentRound.decision_sec : firstRoundStartSec + 1.1;
  const roundLocalFrame = Math.max(0, frame - Math.round(roundStartSec * fps));
  const decisionOffsetFrames = Math.max(0, Math.round((roundDecisionSec - roundStartSec) * fps));
  const isDecided = Boolean(currentRound) && currentTimeSec >= roundDecisionSec;

  const winningSide = currentRound ? currentRound.decision.selected_side : 'left';
  const statMargin = currentRound ? getDecisionMargin(currentRound.decision, lang) : '';
  const criterion = currentRound
    ? getDecisionCriterion(currentRound.decision, lang)
    : isEs
      ? 'Valor Máximo de Carrera'
      : isPt
        ? 'Valor Máximo na Carreira'
        : 'Career Peak Value';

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
        backgroundColor: BRAND_COLORS.DEEP_SLATE,
        overflow: 'hidden',
        fontFamily: BRAND_FONTS.UI,
      }}
    >
      {/* Layer 1: Stadium Atmosphere (Z: 10) */}
      <BackgroundLayer />

      {/* Layer 2: Master Avatar Video Player in lower presenter band (Z: 20) */}
      <AvatarLayer rounds={rounds} outroStartSec={outroStartSec} />

      {/* Layer 3: Dynamic Comparison Cards & Intro / Outro Modals in upper-middle band (Z: 30) */}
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
              top: LAYOUT_ZONES.MODAL_BAND_TOP,
              left: SAFE_ZONE.SAFE_LEFT,
              width: SAFE_ZONE.SAFE_RIGHT - SAFE_ZONE.SAFE_LEFT,
              background: 'rgba(30, 41, 59, 0.94)',
              border: '2px solid rgba(16, 185, 129, 0.45)',
              borderRadius: 28,
              padding: '28px 28px',
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              boxShadow: '0 22px 54px rgba(2, 6, 23, 0.7)',
              transform: `translateY(${interpolate(introSpring, [0, 1], [50, 0])}px) scale(${introSpring})`,
              opacity: introSpring,
            }}
          >
            <div
              style={{
                background: 'rgba(16, 185, 129, 0.16)',
                border: `1px solid ${BRAND_COLORS.DARK_EMERALD}`,
                borderRadius: 14,
                padding: '6px 20px',
                color: BRAND_COLORS.DARK_EMERALD,
                fontFamily: BRAND_FONTS.UI,
                fontSize: 16,
                fontWeight: 700,
                letterSpacing: '0.12em',
                textTransform: 'uppercase',
                marginBottom: 14,
              }}
            >
              {isEs
                ? `DUELO HISTÓRICO DE ${rounds.length} RONDAS`
                : isPt
                  ? `DUELO HISTÓRICO DE ${rounds.length} RODADAS`
                  : `${rounds.length}-ROUND HISTORIC CLASH`}
            </div>

            <div
              style={{
                color: BRAND_COLORS.TEXT_CRISP,
                fontFamily: BRAND_FONTS.HEADLINE,
                fontStyle: 'italic',
                fontSize: 44,
                fontWeight: 800,
                lineHeight: 1.12,
                textTransform: 'uppercase',
                textShadow: '0 4px 20px rgba(2, 6, 23, 0.8)',
                marginBottom: 14,
              }}
            >
              {isEs
                ? '¿QUIÉN TUVO EL MEJOR PRIME?'
                : isPt
                  ? 'QUEM TEVE O MAIOR AUGE NA CARREIRA?'
                  : 'WHO HAD THE HIGHER CAREER PEAK?'}
            </div>

            <div
              style={{
                color: BRAND_COLORS.TEXT_CRISP,
                fontFamily: BRAND_FONTS.UI,
                fontSize: 20,
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                background: 'rgba(15, 23, 42, 0.78)',
                padding: '8px 20px',
                borderRadius: 14,
                border: '1px solid rgba(148, 163, 184, 0.24)',
              }}
            >
              {isEs
                ? 'SI NO ESTÁS DE ACUERDO, COMENTA 👇'
                : isPt
                  ? 'SE DISCORDAR, DEIXE UM COMENTÁRIO 👇'
                  : 'IF YOU DISAGREE DROP A COMMENT 👇'}
            </div>
          </div>
        )}

        {/* 1-on-1 Active Round Cards */}
        {!isIntro && !isOutro && currentRound && (
          <div
            style={{
              position: 'absolute',
              top: LAYOUT_ZONES.CARD_BAND_TOP,
              left: SAFE_ZONE.SAFE_LEFT,
              width: SAFE_ZONE.SAFE_RIGHT - SAFE_ZONE.SAFE_LEFT,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            {/* Left Card */}
            <ComparisonCard
              player={currentRound.player_left}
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
                width: 64,
                height: 64,
                borderRadius: '50%',
                background: `linear-gradient(135deg, ${BRAND_COLORS.SLATE_CARD} 0%, ${BRAND_COLORS.DEEP_SLATE} 100%)`,
                border: `2px solid ${BRAND_COLORS.DARK_EMERALD}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: BRAND_COLORS.DARK_EMERALD,
                fontFamily: BRAND_FONTS.HEADLINE,
                fontSize: 22,
                fontWeight: 800,
                fontStyle: 'italic',
                boxShadow: '0 8px 24px rgba(2, 6, 23, 0.6)',
                zIndex: 25,
              }}
            >
              VS
            </div>

            {/* Right Card */}
            <ComparisonCard
              player={currentRound.player_right}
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

        {/* Outro CTA Display with Final H2H Score */}
        {isOutro && (
          <div
            style={{
              position: 'absolute',
              top: LAYOUT_ZONES.MODAL_BAND_TOP,
              left: SAFE_ZONE.SAFE_LEFT,
              width: SAFE_ZONE.SAFE_RIGHT - SAFE_ZONE.SAFE_LEFT,
              background: 'rgba(30, 41, 59, 0.95)',
              border: `3px solid ${BRAND_COLORS.DARK_EMERALD}`,
              borderRadius: 32,
              padding: '26px 28px',
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              boxShadow: '0 0 46px rgba(16, 185, 129, 0.32), 0 26px 64px rgba(2, 6, 23, 0.8)',
              transform: `translateY(${interpolate(outroSpring, [0, 1], [60, 0])}px) scale(${outroSpring})`,
              opacity: outroSpring,
            }}
          >
            {/* Final H2H Scoreboard Banner */}
            <div
              data-testid="outro-final-h2h-score"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 18,
                background: 'rgba(15, 23, 42, 0.85)',
                border: '1.5px solid rgba(16, 185, 129, 0.45)',
                borderRadius: 20,
                padding: '10px 24px',
                marginBottom: 16,
              }}
            >
              <Img src={homeCrestSrc} style={{ width: 46, height: 46, objectFit: 'contain' }} />
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  fontFamily: BRAND_FONTS.HEADLINE,
                  fontSize: 44,
                  fontWeight: 800,
                  lineHeight: 1,
                }}
              >
                <span
                  style={{
                    color:
                      homeWins >= awayWins ? BRAND_COLORS.DARK_EMERALD : BRAND_COLORS.TEXT_CRISP,
                  }}
                >
                  {homeWins}
                </span>
                <span style={{ color: BRAND_COLORS.MUTED_SLATE, fontSize: 32 }}>-</span>
                <span
                  style={{
                    color:
                      awayWins >= homeWins ? BRAND_COLORS.DARK_EMERALD : BRAND_COLORS.TEXT_CRISP,
                  }}
                >
                  {awayWins}
                </span>
              </div>
              <Img src={awayCrestSrc} style={{ width: 46, height: 46, objectFit: 'contain' }} />
            </div>

            <div
              style={{
                color: BRAND_COLORS.TEXT_CRISP,
                fontFamily: BRAND_FONTS.HEADLINE,
                fontStyle: 'italic',
                fontSize: 42,
                fontWeight: 800,
                lineHeight: 1.12,
                letterSpacing: '0.03em',
                textTransform: 'uppercase',
                textShadow: '0 4px 20px rgba(2, 6, 23, 0.8)',
                marginBottom: 10,
              }}
            >
              {outroCta.headline}
            </div>

            <div
              style={{
                color: BRAND_COLORS.MUTED_SLATE,
                fontFamily: BRAND_FONTS.DATA,
                fontSize: 22,
                fontWeight: 600,
                letterSpacing: '0.02em',
                marginBottom: 20,
              }}
            >
              {outroCta.subheadline}
            </div>

            {/* Clean Domain Action Pill */}
            <div
              style={{
                background: BRAND_COLORS.DARK_EMERALD,
                color: BRAND_COLORS.CTA_INK,
                borderRadius: 20,
                padding: '14px 32px',
                fontFamily: BRAND_FONTS.UI,
                fontSize: 22,
                fontWeight: 700,
                letterSpacing: '0.05em',
                textTransform: 'uppercase',
                boxShadow: '0 8px 28px rgba(16, 185, 129, 0.45)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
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
        homeWins={homeWins}
        awayWins={awayWins}
      />

      {/* Layer 5: Unified Audio Mix (Z: 50) */}
      <AudioMixer rounds={rounds} totalDurationFrames={durationInFrames} musicTrack={musicTrack} />
    </AbsoluteFill>
  );
};
