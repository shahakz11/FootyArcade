import { Config } from '@remotion/cli/config';
import { enableTailwind } from '@remotion/tailwind';
import fs from 'fs';

Config.overrideWebpackConfig((currentConfiguration) => {
  return enableTailwind(currentConfiguration);
});

Config.overrideWidth(1080);
Config.overrideHeight(1920);
Config.overrideFps(30);

const browserCandidates =
  process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

const localChrome = browserCandidates.find((candidate) => fs.existsSync(candidate));
if (localChrome) {
  Config.setBrowserExecutable(localChrome);
}

const isLinux = process.platform === 'linux';

Config.setChromiumOpenGlRenderer(isLinux ? 'swangle' : 'angle');
Config.setAudioCodec('aac');
