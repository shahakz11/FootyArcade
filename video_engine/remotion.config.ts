import { Config } from "@remotion/cli/config";
import { enableTailwind } from "@remotion/tailwind";
import fs from "fs";

Config.overrideWebpackConfig((currentConfiguration) => {
  return enableTailwind(currentConfiguration);
});

Config.overrideWidth(1080);
Config.overrideHeight(1920);
Config.overrideFps(30);

const localChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (fs.existsSync(localChrome)) {
  Config.setBrowserExecutable(localChrome);
}

Config.setChromiumOpenGlRenderer("angle");
Config.setAudioCodec("aac");
