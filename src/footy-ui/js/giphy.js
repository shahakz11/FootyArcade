// Lazy-only Giphy proxy helper (used by modal.js and var.js)
import { FEEDBACK_WEBHOOK_URL } from './core.js';

export function fetchGiphyGif(query, callback) {
  const q = String(query || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  if (!q || !FEEDBACK_WEBHOOK_URL) return callback(null);
  fetch(`${FEEDBACK_WEBHOOK_URL}?action=giphy_search&q=${encodeURIComponent(q)}`)
    .then((r) => {
      if (!r?.ok) throw new Error(r?.status);
      return r.json();
    })
    .then((d) => {
      const u = typeof d?.gifUrl === 'string' ? d.gifUrl.trim() : '';
      callback(/^https?:\/\//i.test(u) ? u : null);
    })
    .catch((err) => {
      console.warn('Giphy:', err);
      callback(null);
    });
}
