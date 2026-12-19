import React from 'react';
import { CalculateMetadataFunction, Composition } from 'remotion';
import { LineMUpComposition } from './LineMUpComposition';
import { LineUpVideoPayload, getOutroCta, getRoundTimings } from './types';
import defaultPayloadRaw from '../../data/video_payloads/linemup_day_1.json';
import './style.css';

const FPS = 30;
const DEFAULT_DURATION_SEC = 32.0;

const defaultPayload = defaultPayloadRaw as unknown as LineUpVideoPayload;

export const computeDurationInFrames = (
  payload?: Partial<LineUpVideoPayload>,
  fps: number = FPS
): number => {
  const explicitDuration = payload?.durationSec ?? payload?.duration_sec;
  if (
    typeof explicitDuration === 'number' &&
    Number.isFinite(explicitDuration) &&
    explicitDuration > 0
  ) {
    return Math.max(1, Math.round(explicitDuration * fps));
  }

  const outro = payload ? getOutroCta(payload as LineUpVideoPayload) : undefined;
  const outroStart = outro?.startSec ?? outro?.start_sec;
  const outroDuration = outro?.durationSec ?? outro?.duration_sec ?? 3.0;
  if (typeof outroStart === 'number' && Number.isFinite(outroStart) && outroStart >= 0) {
    return Math.max(1, Math.round((outroStart + outroDuration) * fps));
  }

  const rounds = payload?.rounds || [];
  if (rounds.length > 0) {
    const lastRound = rounds[rounds.length - 1];
    const { endSec } = getRoundTimings(lastRound);
    return Math.max(1, Math.round((endSec + outroDuration) * fps));
  }

  return Math.round(DEFAULT_DURATION_SEC * fps);
};

const calculateMetadata: CalculateMetadataFunction<Record<string, unknown>> = ({ props }) => {
  const payload = props as unknown as LineUpVideoPayload;
  return {
    durationInFrames: computeDurationInFrames(payload, FPS),
    fps: FPS,
    width: 1080,
    height: 1920,
  };
};

export const RemotionRoot: React.FC = () => {
  const durationInFrames = computeDurationInFrames(defaultPayload, FPS);

  return (
    <Composition
      id="LineMUpMatch"
      component={LineMUpComposition as unknown as React.ComponentType<Record<string, unknown>>}
      durationInFrames={durationInFrames}
      fps={FPS}
      width={1080}
      height={1920}
      defaultProps={defaultPayload as unknown as Record<string, unknown>}
      calculateMetadata={calculateMetadata}
    />
  );
};
