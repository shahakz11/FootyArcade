import React from 'react';
import { Audio, Sequence, interpolate, staticFile, useVideoConfig } from 'remotion';
import { Round, getRoundTimings } from '../types';

interface AudioMixerProps {
  rounds: Round[];
  totalDurationFrames: number;
}

export const AudioMixer: React.FC<AudioMixerProps> = ({ rounds, totalDurationFrames }) => {
  const { fps } = useVideoConfig();

  // -14dB linear volume = 10^(-14/20) ≈ 0.20
  const musicVolume = 0.2;
  const fadeOutFrames = Math.min(Math.round(1.5 * fps), Math.max(1, totalDurationFrames));
  const fadeStartFrame = Math.max(0, totalDurationFrames - fadeOutFrames);

  const backgroundVolume = (frame: number): number => {
    if (totalDurationFrames <= 0 || fadeStartFrame >= totalDurationFrames) {
      return musicVolume;
    }
    return interpolate(frame, [fadeStartFrame, totalDurationFrames], [musicVolume, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });
  };

  return (
    <>
      {/* Background Phonk Track Bed (-14dB) with smooth end fade-out */}
      <Audio
        loop
        loopVolumeCurveBehavior="extend"
        src={staticFile('assets/audio/brazilian_phonk_drift.wav')}
        volume={backgroundVolume}
      />

      {/* Synchronized Procedural SFX per Round */}
      {rounds.map((round, idx) => {
        const { startSec, decisionSec } = getRoundTimings(round);
        const cardEntryFrame = Math.round(startSec * fps);
        const decisionFrame = Math.round(decisionSec * fps);

        return (
          <React.Fragment key={idx}>
            {/* Card Entry Modern Whoosh SFX */}
            <Sequence from={cardEntryFrame} durationInFrames={Math.round(0.4 * fps)}>
              <Audio src={staticFile('assets/audio/modern_whoosh.wav')} volume={0.8} />
            </Sequence>

            {/* Decision Modern Winner Reveal Impact SFX (No ticking/tinkering countdown) */}
            <Sequence from={decisionFrame} durationInFrames={Math.round(0.6 * fps)}>
              <Audio src={staticFile('assets/audio/modern_impact.wav')} volume={0.9} />
            </Sequence>
          </React.Fragment>
        );
      })}
    </>
  );
};
