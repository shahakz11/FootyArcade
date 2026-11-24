import React from "react";
import { Audio, Loop, Sequence, staticFile, useVideoConfig } from "remotion";
import { Round, getRoundTimings } from "../types";

interface AudioMixerProps {
  rounds: Round[];
  totalDurationFrames: number;
}

export const AudioMixer: React.FC<AudioMixerProps> = ({
  rounds,
  totalDurationFrames
}) => {
  const { fps } = useVideoConfig();

  // brazilian_phonk_drift.wav is 10.0 seconds = 300 frames at 30 fps
  const phonkLoopDurationFrames = Math.round(10.0 * fps);
  // -14dB linear volume = 10^(-14/20) ≈ 0.20
  const musicVolume = 0.20;

  return (
    <>
      {/* Background Phonk Track Bed (-14dB) */}
      <Loop durationInFrames={phonkLoopDurationFrames}>
        <Audio
          src={staticFile("assets/audio/brazilian_phonk_drift.wav")}
          volume={musicVolume}
        />
      </Loop>

      {/* Synchronized Procedural SFX per Round */}
      {rounds.map((round, idx) => {
        const { startSec, decisionSec } = getRoundTimings(round);
        const cardEntryFrame = Math.round(startSec * fps);
        const decisionFrame = Math.round(decisionSec * fps);

        return (
          <React.Fragment key={idx}>
            {/* Card Entry Modern Whoosh SFX */}
            <Sequence from={cardEntryFrame} durationInFrames={Math.round(0.4 * fps)}>
              <Audio
                src={staticFile("assets/audio/modern_whoosh.wav")}
                volume={0.80}
              />
            </Sequence>

            {/* Decision Modern Winner Reveal Impact SFX (No ticking/tinkering countdown) */}
            <Sequence from={decisionFrame} durationInFrames={Math.round(0.6 * fps)}>
              <Audio
                src={staticFile("assets/audio/modern_impact.wav")}
                volume={0.90}
              />
            </Sequence>
          </React.Fragment>
        );
      })}
    </>
  );
};
