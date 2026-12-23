// Synchronous beforeinstallprompt buffer shared by shell.js, index.js, and pwa.js
let prompt = null,
  win = null;
const onPrompt = (e) => {
  e.preventDefault();
  prompt = e;
};
const detach = () => {
  win?.removeEventListener?.('beforeinstallprompt', onPrompt);
  win = null;
};
export function ensurePwaPromptBuffer() {
  if (
    typeof window === 'undefined' ||
    !window.addEventListener ||
    window.__faPwaBuffer ||
    win === window
  )
    return;
  detach();
  prompt = null;
  (win = window).addEventListener('beforeinstallprompt', onPrompt);
}
export function consumeBufferedInstallPrompt() {
  detach();
  const p = prompt;
  prompt = null;
  return p;
}
ensurePwaPromptBuffer();
