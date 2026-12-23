import React from 'react';
import { Audio, Sequence, interpolate, staticFile, useVideoConfig } from 'remotion';
import { DEFAULT_MUSIC_TRACK, Round, getRoundTimings } from '../types';

interface AudioMixerProps {
  rounds: Round[];
  totalDurationFrames: number;
  musicTrack?: string;
  narrationAudio?: string;
}

export const AudioMixer: React.FC<AudioMixerProps> = ({
  rounds,
  totalDurationFrames,
  musicTrack,
  narrationAudio,
}) => {
  const { fps } = useVideoConfig();

  const resolvedMusicTrack = (musicTrack || '').trim().replace(/^\/+/, '') || DEFAULT_MUSIC_TRACK;
  const resolvedNarrationAudio = (narrationAudio || '').trim().replace(/^\/+/, '');
  const hasNarration = Boolean(resolvedNarrationAudio);

  // Duck background bed under Edge-TTS voiceover; preserve -14dB (0.20) in preview/no-narration mode
  const musicVolume = hasNarration ? 0.14 : 0.2;
  const whooshVolume = hasNarration ? 0.55 : 0.8;
  const impactVolume = hasNarration ? 0.65 : 0.9;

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
      {/* Background Music Track Bed (rotated via audio_manager, ducked under voiceover) */}
      <Audio
        loop
        loopVolumeCurveBehavior="extend"
        src={staticFile(resolvedMusicTrack)}
        volume={backgroundVolume}
      />

      {/* Pre-synthesized Edge-TTS Narration Track */}
      {hasNarration && <Audio src={staticFile(resolvedNarrationAudio)} volume={1} />}

      {/* Synchronized Procedural SFX per Round */}
      {rounds.map((round, idx) => {
        const { startSec, decisionSec } = getRoundTimings(round);
        const cardEntryFrame = Math.round(startSec * fps);
        const decisionFrame = Math.round(decisionSec * fps);

        return (
          <React.Fragment key={idx}>
            {/* Card Entry Modern Whoosh SFX */}
            <Sequence from={cardEntryFrame} durationInFrames={Math.round(0.4 * fps)}>
              <Audio src={staticFile('assets/audio/modern_whoosh.wav')} volume={whooshVolume} />
            </Sequence>

            {/* Decision Modern Winner Reveal Impact SFX (No ticking/tinkering countdown) */}
            <Sequence from={decisionFrame} durationInFrames={Math.round(0.6 * fps)}>
              <Audio src={staticFile('assets/audio/modern_impact.wav')} volume={impactVolume} />
            </Sequence>
          </React.Fragment>
        );
      })}
    </>
  );
};
