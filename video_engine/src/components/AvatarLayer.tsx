import React, { useMemo } from 'react';
import { Loop, OffthreadVideo, Sequence, staticFile, useVideoConfig } from 'remotion';
import { Round } from '../types';
import { LAYOUT_ZONES } from '../theme';

interface AvatarLayerProps {
  rounds?: Round[];
  outroStartSec?: number;
}

interface AvatarSegment {
  id: string;
  from: number;
  durationInFrames: number;
  clip: string;
}

const toTransparentAvatarClip = (clipNameOrPath: string): string =>
  clipNameOrPath.replace(/\.mp4$/i, '.webm');

export const AvatarLayer: React.FC<AvatarLayerProps> = ({ rounds = [], outroStartSec = 29.0 }) => {
  const { fps, durationInFrames } = useVideoConfig();

  // Clip duration is 118 frames (3.933s at 30fps)
  const clipDurationFrames = 118;

  // Build continuous timeline segments
  const segments = useMemo<AvatarSegment[]>(() => {
    const list: AvatarSegment[] = [];

    if (!rounds || rounds.length === 0) {
      list.push({
        id: 'fallback-idle',
        from: 0,
        durationInFrames: durationInFrames || 960,
        clip: 'assets/avatar_clips/avatar_point_up_idle.webm',
      });
      return list;
    }

    let cursorFrame = 0;
    const firstRound = rounds[0];
    const firstStartSec = firstRound.start_sec ?? 1.5;
    const introEndFrame = Math.round(firstStartSec * fps);

    // 1. Intro sequence (pointing up idle)
    if (introEndFrame > 0) {
      list.push({
        id: 'intro-idle',
        from: 0,
        durationInFrames: introEndFrame,
        clip: 'assets/avatar_clips/avatar_point_up_idle.webm',
      });
      cursorFrame = introEndFrame;
    }

    // 2. Active comparison rounds: each round plays its coherent pointing clip
    // (starts in neutral rest, raises hand, points to winner, lowers hand to neutral)
    for (let i = 0; i < rounds.length; i++) {
      const r = rounds[i];
      const startSec = r.start_sec ?? cursorFrame / fps;
      const endSec = r.end_sec ?? startSec + 2.5;
      const startFrame = Math.round(startSec * fps);
      const endFrame = Math.round(endSec * fps);

      // Fill gap before round if any
      if (startFrame > cursorFrame) {
        list.push({
          id: `gap-before-round-${i + 1}`,
          from: cursorFrame,
          durationInFrames: startFrame - cursorFrame,
          clip: 'assets/avatar_clips/avatar_neutral_idle.webm',
        });
      }

      const roundDuration = endFrame - startFrame;
      if (roundDuration > 0) {
        const chosenClipName = toTransparentAvatarClip(
          r.avatar_clip ||
            (r.decision.selected_side === 'left'
              ? 'avatar_walk_off_left.webm'
              : 'avatar_walk_off_right.webm')
        );
        list.push({
          id: `round-${i + 1}-pointing`,
          from: startFrame,
          durationInFrames: roundDuration,
          clip: `assets/avatar_clips/${chosenClipName}`,
        });
      }

      cursorFrame = endFrame;
    }

    // 3. Gap before outro if any
    const outroStartFrame = Math.round(outroStartSec * fps);
    if (outroStartFrame > cursorFrame) {
      list.push({
        id: 'gap-before-outro',
        from: cursorFrame,
        durationInFrames: outroStartFrame - cursorFrame,
        clip: 'assets/avatar_clips/avatar_neutral_idle.webm',
      });
      cursorFrame = outroStartFrame;
    }

    // 4. Outro sequence (neutral idle)
    const totalFrames = durationInFrames || 1020;
    if (totalFrames > cursorFrame) {
      list.push({
        id: 'outro-idle',
        from: cursorFrame,
        durationInFrames: totalFrames - cursorFrame,
        clip: 'assets/avatar_clips/avatar_neutral_idle.webm',
      });
    }

    return list;
  }, [rounds, outroStartSec, fps, durationInFrames]);

  return (
    <div
      style={{
        position: 'absolute',
        bottom: 0,
        left: 0,
        width: 1080,
        height: 1920,
        overflow: 'hidden',
        zIndex: 20,
        pointerEvents: 'none',
      }}
    >
      {/* Pre-keyed Transparent Avatar Video Container anchored in lower presenter band */}
      <div
        style={{
          width: 1080,
          height: 1920,
          position: 'absolute',
          bottom: LAYOUT_ZONES.PRESENTER_BOTTOM_OFFSET,
          left: 0,
          transformOrigin: '50% 100%',
          transform: `scale(${LAYOUT_ZONES.PRESENTER_SCALE}) translateZ(0)`,
        }}
      >
        {segments.map((segment) => (
          <Sequence
            key={segment.id}
            from={segment.from}
            durationInFrames={segment.durationInFrames}
            layout="none"
          >
            <Loop durationInFrames={clipDurationFrames}>
              <OffthreadVideo
                src={staticFile(segment.clip)}
                transparent
                style={{
                  width: 1080,
                  height: 1920,
                  objectFit: 'cover',
                }}
                muted
              />
            </Loop>
          </Sequence>
        ))}
      </div>
    </div>
  );
};
