// On-demand sound effects loader (gameplay-only; re-exported from core.js for direct module consumers)
import { $el, getDisplayPrefs } from './core.js';
import { runtimeState } from './state.js';

let _sfxS;
export function playSfx(cue) {
  if (getDisplayPrefs().sound === 'off') return;
  if (typeof window < 'u' && window.FootySfx?.play) return cue && window.FootySfx.play(cue);
  if (typeof document > 'u') return;
  if (!_sfxS) {
    _sfxS = $el('script');
    const [base, q] = (runtimeState.entryScriptUrl || '/games/').split('#')[0].split('?');
    _sfxS.src = `${base.replace(/[^/]+$/, '')}footy-sfx.min.js${q ? `?${q}` : ''}`;
    _sfxS.onerror = () => (_sfxS = 0);
    document.head?.appendChild?.(_sfxS);
  }
  if (cue) _sfxS.addEventListener?.('load', () => playSfx(cue), { once: true });
}
