// Animated life counter with ARIA live announcements
import { $id, isSpanishLocale, _tKey } from './core.js';
import { FootyAnnouncer } from './accessibility.js';
import { toast } from './notifications.js';
import { trackEvent } from './analytics.js';

// ────────────────────────────────────────────────────────
// 2. FootyLives — Life counter with animation
// ────────────────────────────────────────────────────────
/**
 * @param {object} cfg
 * @param {string}   cfg.counterId  — ID of the <span> showing the number
 * @param {string}   cfg.heartId    — ID of the heart icon element (optional)
 * @param {number}   cfg.initial    — Starting lives
 * @param {Function} [cfg.onDead]   — Called when lives reach 0
 * @param {Function} [cfg.onChange] — Called whenever lives change (newVal)
 */
export function FootyLives(cfg, onDeadCb) {
  const options =
    typeof cfg === 'number'
      ? { initial: cfg, counterId: 'lives-counter', heartId: 'fa-heart-icon', onDead: onDeadCb }
      : cfg || {};
  const initialLives = options.initial !== undefined ? options.initial : 5;
  let lives = initialLives;
  const counterEl = options.counterId ? $id(options.counterId) : $id('lives-counter');
  const heartEl = options.heartId ? $id(options.heartId) : null;
  const addBtn = options.addBtnId ? $id(options.addBtnId) : null;
  const maxForAdd = options.maxLivesForAdd !== undefined ? options.maxLivesForAdd : initialLives;

  const isOver = () => typeof options.isGameOver === 'function' && Boolean(options.isGameOver());

  function syncAddBtn() {
    if (!addBtn?.classList) return;
    addBtn.classList.toggle('hidden', isOver() || lives <= 0 || lives >= maxForAdd);
  }

  function announceLivesCount(count) {
    const isEs = isSpanishLocale();
    const msg =
      count <= 0
        ? _tKey('a11y_lives_none', isEs ? 'No quedan vidas' : 'No lives remaining')
        : count === 1
          ? _tKey('a11y_lives_remaining_one', isEs ? 'Queda 1 vida' : '1 life remaining')
          : _tKey(
              'a11y_lives_remaining_many',
              isEs ? `Quedan ${count} vidas` : `${count} lives remaining`,
              { count }
            );
    FootyAnnouncer.announce(msg, 'polite');
  }

  function update(prevLives, updateOpts) {
    if (counterEl) counterEl.textContent = lives;

    // Pulse animation on the heart
    const target = heartEl || counterEl?.closest('[data-fa-heart]');
    if (target) {
      target.classList.remove('fa-heart-pulse');
      // Force reflow to restart animation
      void target.offsetWidth;
      target.classList.add('fa-heart-pulse');
    }

    if (updateOpts && updateOpts.announce && lives !== prevLives) {
      announceLivesCount(lives);
    }

    if (options.onChange) options.onChange(lives);
    if (lives <= 0 && options.onDead) options.onDead();
    syncAddBtn();
  }

  this.get = () => lives;
  this.set = (n, opts = {}) => {
    const prev = lives;
    lives = n;
    update(prev, { announce: !opts?.silent });
  };
  this.add = (n = 1, reason = 'bonus', opts = {}) => {
    const before = lives;
    lives += n;
    // Skip duplicate FootyLives announcement when toast() announces the bonus life or VAR announces the overrule
    update(before, { announce: false });
    trackEvent('extra_life', {
      lives: lives,
      extraDetails: `before: ${before} | after: ${lives} | added: ${n} | reason: ${reason}`,
    });
    if (!opts?.silent && reason !== 'var' && reason !== 'var_overrule') {
      const toastMsg = _tKey(
        'toast_life_added',
        isSpanishLocale() ? '¡+1 Vida! ❤️' : '+1 Life! ❤️'
      );
      toast(toastMsg, 'success');
    }
  };
  this.lose = (n = 1) => {
    const prev = lives;
    lives = Math.max(0, lives - n);
    update(prev, { announce: true });
  };
  this.loseLife = this.lose;
  this.isDead = () => lives <= 0;
  this.syncAddBtn = syncAddBtn;

  if (addBtn?.addEventListener) {
    addBtn.addEventListener('click', () => {
      if (isOver() || lives >= maxForAdd) return;
      this.add();
      if (typeof options.onAddLife === 'function') options.onAddLife();
    });
  }

  // Render initial value
  if (counterEl) counterEl.textContent = lives;
  syncAddBtn();
}
