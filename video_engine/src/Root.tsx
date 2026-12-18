import React from "react";
import { Composition } from "remotion";
import { LineMUpComposition } from "./LineMUpComposition";
import { LineUpVideoPayload } from "./types";
import defaultPayloadRaw from "../../data/video_payloads/linemup_day_1.json";
import "./style.css";

const defaultPayload = defaultPayloadRaw as unknown as LineUpVideoPayload;

export const RemotionRoot: React.FC = () => {
  const durationSec =
    defaultPayload.durationSec ?? defaultPayload.duration_sec ?? 32.0;
  const durationInFrames = Math.round(durationSec * 30);

  return (
    <Composition
      id="LineMUpMatch"
      component={
        LineMUpComposition as unknown as React.ComponentType<
          Record<string, unknown>
        >
      }
      durationInFrames={durationInFrames}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={defaultPayload as unknown as Record<string, unknown>}
    />
  );
};
