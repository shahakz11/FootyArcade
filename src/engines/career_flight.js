const tr = (key, fallback, vars) => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function') {
    return FootyI18n.tr(key, fallback, vars);
  }
  if (!vars || typeof fallback !== 'string') return fallback;
  return fallback.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
};

const GAME_ID = 'career_flight';
const ACCENT_HEX = '#0284c7';
const INITIAL_LIVES = 5;
const SVG_NS = 'http://www.w3.org/2000/svg';

// Equirectangular projection into a 1000 x 500 world coordinate space
function projectLatLon(lat, lon) {
  const x = ((Number(lon) + 180) / 360) * 1000;
  const y = ((90 - Number(lat)) / 180) * 500;
  return { x, y };
}

// Lightweight vector continent silhouettes in (lon, lat) degrees — zero external tile dependencies
const WORLD_POLYGONS = [
  // Great Britain
  [
    [-5.5, 50.1],
    [-3.1, 51.4],
    [-4.8, 55.2],
    [-5.2, 58.5],
    [-2.0, 57.6],
    [-1.4, 55.0],
    [1.7, 52.5],
    [1.4, 51.1],
    [-2.0, 50.6],
  ],
  // Ireland
  [
    [-10.2, 51.8],
    [-9.5, 54.4],
    [-6.0, 55.2],
    [-6.1, 52.2],
  ],
  // Continental Europe (Iberia, France, Low Countries, Germany, Poland, Balkans, Italy)
  [
    [-9.3, 38.7],
    [-8.9, 43.3],
    [-1.8, 43.4],
    [-4.6, 48.4],
    [2.0, 51.0],
    [8.6, 54.0],
    [10.8, 57.7],
    [12.5, 55.5],
    [14.2, 53.9],
    [21.0, 55.5],
    [28.5, 59.8],
    [39.0, 64.0],
    [45.0, 55.0],
    [40.0, 47.0],
    [31.0, 46.5],
    [28.0, 41.2],
    [23.7, 37.9],
    [20.0, 39.8],
    [13.8, 45.6],
    [12.5, 44.0],
    [18.3, 40.2],
    [15.8, 38.0],
    [12.4, 41.9],
    [8.9, 44.4],
    [5.4, 43.3],
    [3.1, 42.4],
    [-0.5, 38.4],
    [-5.6, 36.0],
    [-8.9, 37.0],
  ],
  // Scandinavia
  [
    [5.2, 59.0],
    [6.5, 62.5],
    [14.0, 68.0],
    [28.0, 70.8],
    [30.5, 67.0],
    [25.5, 65.0],
    [21.5, 61.0],
    [18.5, 59.3],
    [15.5, 56.1],
    [11.0, 58.9],
  ],
  // Sicily & Sardinia
  [
    [12.5, 37.8],
    [15.6, 38.2],
    [15.1, 36.7],
  ],
  [
    [8.2, 41.1],
    [9.7, 40.9],
    [9.5, 39.0],
    [8.4, 39.1],
  ],
  // Turkey & Middle East
  [
    [26.2, 39.8],
    [35.5, 42.0],
    [43.0, 41.0],
    [48.5, 30.0],
    [56.5, 22.5],
    [52.0, 15.5],
    [43.5, 12.8],
    [35.0, 29.0],
    [36.0, 36.5],
    [27.0, 37.0],
  ],
  // Africa
  [
    [-17.2, 14.7],
    [-13.0, 27.5],
    [-6.0, 35.8],
    [10.8, 37.0],
    [25.0, 31.6],
    [32.5, 31.2],
    [43.0, 11.5],
    [51.2, 11.8],
    [40.5, -10.5],
    [32.8, -26.0],
    [18.4, -34.4],
    [12.0, -17.0],
    [9.0, 4.0],
    [-7.5, 4.5],
  ],
  // South America
  [
    [-81.0, 5.0],
    [-75.5, 11.0],
    [-61.5, 10.5],
    [-49.5, 1.0],
    [-35.0, -6.0],
    [-38.5, -15.5],
    [-43.2, -23.0],
    [-53.5, -34.0],
    [-65.0, -43.0],
    [-68.0, -55.0],
    [-74.0, -46.0],
    [-71.5, -30.0],
    [-77.0, -12.0],
  ],
  // North & Central America
  [
    [-165.0, 62.0],
    [-140.0, 70.0],
    [-95.0, 69.0],
    [-64.0, 59.0],
    [-55.0, 47.0],
    [-70.0, 42.0],
    [-80.2, 25.5],
    [-82.5, 28.0],
    [-97.0, 26.0],
    [-96.0, 19.0],
    [-87.0, 21.0],
    [-83.0, 10.0],
    [-78.0, 8.5],
    [-92.0, 14.5],
    [-105.0, 20.0],
    [-117.0, 32.5],
    [-124.5, 48.0],
    [-138.0, 59.0],
  ],
  // Asia
  [
    [45.0, 55.0],
    [60.0, 68.0],
    [105.0, 73.0],
    [160.0, 65.0],
    [142.0, 52.0],
    [131.0, 43.0],
    [122.0, 31.0],
    [109.0, 19.0],
    [103.8, 1.3],
    [98.0, 16.0],
    [88.0, 22.0],
    [77.5, 8.1],
    [68.0, 24.0],
    [57.0, 26.0],
    [48.5, 30.0],
  ],
  // Japan
  [
    [130.0, 31.5],
    [136.0, 34.5],
    [141.0, 40.5],
    [145.0, 43.5],
    [141.0, 45.0],
    [135.5, 35.5],
  ],
  // Australia
  [
    [114.0, -22.0],
    [130.0, -12.0],
    [143.0, -11.0],
    [153.5, -28.0],
    [149.0, -37.5],
    [135.0, -35.0],
    [115.0, -34.0],
  ],
];

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function formatFee(fee) {
  const n = Number(fee);
  if (!Number.isFinite(n) || n <= 0) {
    return tr('cf_free_transfer', 'Free Transfer');
  }
  if (n >= 1000000) {
    const m = n / 1000000;
    return `€${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  if (n >= 1000) {
    return `€${Math.round(n / 1000)}K`;
  }
  return `€${Math.round(n)}`;
}

function formatKm(km) {
  return Math.round(Number(km) || 0).toLocaleString();
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createSvgEl(tag, attrs = {}) {
  const el =
    typeof document.createElementNS === 'function'
      ? document.createElementNS(SVG_NS, tag)
      : document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  });
  return el;
}

FootyUI.bootGamePermalink(
  {
    gameId: GAME_ID,
    embeddedData: typeof DAILY_CAREER_FLIGHT_GAME !== 'undefined' ? DAILY_CAREER_FLIGHT_GAME : null,
  },
  ({
    gameData: initialGameData,
    puzzleNum: initialPuzzleNum,
    isBackInTime,
    dayOffset,
    maxBackDays = 7,
    isCustomPuzzle = false,
  }) => {
    let activeGameData = initialGameData;
    let puzzleNum = initialPuzzleNum;
    const gameNote = typeof GAME_NOTE !== 'undefined' ? GAME_NOTE : '';

    // Prepare autocomplete player pool (lazy-loaded full catalog via FootyCatalog)
    const rawPlayers = typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : [];
    const allPlayersList = FootyUI.dedupePlayers(rawPlayers);

    function ensureTargetPlayerIndexed(data) {
      if (!data || !data.player_name) return;
      const targetPid = data.player_id;
      const hasTargetPid =
        targetPid !== undefined && targetPid !== null && String(targetPid).trim() !== '';
      const normTarget = FootyUI.normalizeStr(data.player_name);
      const hasTarget = allPlayersList.some((p) =>
        hasTargetPid
          ? p.player_id != null && String(p.player_id).trim() === String(targetPid).trim()
          : FootyUI.normalizeStr(p.Name) === normTarget
      );
      if (!hasTarget) {
        const entry = {
          Name: data.player_name,
          Nationality: data.nationality || '',
          Position: data.position || 'Player',
          MarketValue: 50000000,
        };
        if (hasTargetPid) entry.player_id = targetPid;
        allPlayersList.push(entry);
      }
    }
    ensureTargetPlayerIndexed(activeGameData);

    // ── Game State ────────────────────────────────────────────
    let revealedLegCount = 1; // Leg 1 revealed on start
    let showSeasonHint = false;
    let showFeeHint = false;
    let wrongGuessesList = [];
    let guessHistory = [];
    let gameOver = false;
    let isWon = false;
    let lastResultModalOpts = null;
    let displayedOdometerKm = 0;
    let odometerRafId = null;

    const recordTimelineStep = (entry) => {
      if (typeof FootyEngineKit?.appendGuessHistory === 'function') {
        FootyEngineKit.appendGuessHistory(guessHistory, entry);
      }
    };

    // FootyUI Controllers
    let storage, wrongGuessesCtrl, livesCtrl, dropdown, modal;

    function getLegs() {
      return Array.isArray(activeGameData?.legs) ? activeGameData.legs : [];
    }

    function computeRevealedDistanceKm(count) {
      const legs = getLegs();
      const limit = Math.min(count, legs.length);
      let sum = 0;
      for (let i = 0; i < limit; i++) {
        sum += Number(legs[i].distance_km) || 0;
      }
      return sum;
    }

    function animateOdometer(targetKm, instant = false) {
      const el = document.getElementById('odometer-value');
      if (!el) return;
      if (odometerRafId) {
        cancelAnimationFrame(odometerRafId);
        odometerRafId = null;
      }
      const roundedTarget = Math.round(targetKm);
      if (instant || prefersReducedMotion() || displayedOdometerKm === roundedTarget) {
        displayedOdometerKm = roundedTarget;
        el.textContent = formatKm(roundedTarget);
        return;
      }
      const startKm = displayedOdometerKm;
      const delta = roundedTarget - startKm;
      const durationMs = 650;
      const startTs = performance.now();
      const tick = (now) => {
        const progress = Math.min(1, (now - startTs) / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        const val = Math.round(startKm + delta * eased);
        displayedOdometerKm = val;
        el.textContent = formatKm(val);
        if (progress < 1) {
          odometerRafId = requestAnimationFrame(tick);
        } else {
          odometerRafId = null;
        }
      };
      odometerRafId = requestAnimationFrame(tick);
    }

    // ── Inline SVG Map Renderer ───────────────────────────────
    function renderStaticWorldMap() {
      const gratGroup = document.getElementById('map-graticule');
      const landGroup = document.getElementById('map-landmasses');
      if (!gratGroup || !landGroup) return;

      gratGroup.innerHTML = '';
      for (let lon = -150; lon <= 150; lon += 30) {
        const p1 = projectLatLon(80, lon);
        const p2 = projectLatLon(-60, lon);
        gratGroup.appendChild(
          createSvgEl('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, class: 'cf-grid' })
        );
      }
      for (let lat = -60; lat <= 75; lat += 15) {
        const p1 = projectLatLon(lat, -180);
        const p2 = projectLatLon(lat, 180);
        gratGroup.appendChild(
          createSvgEl('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, class: 'cf-grid' })
        );
      }

      landGroup.innerHTML = '';
      WORLD_POLYGONS.forEach((ring) => {
        const pts = ring
          .map(([lon, lat]) => {
            const p = projectLatLon(lat, lon);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(' ');
        landGroup.appendChild(createSvgEl('polygon', { points: pts, class: 'cf-land' }));
      });
    }

    function computeAutoViewBox(legsSlice) {
      const pts = [];
      legsSlice.forEach((leg) => {
        if (leg.from_loc) pts.push(projectLatLon(leg.from_loc.lat, leg.from_loc.lon));
        if (leg.to_loc) pts.push(projectLatLon(leg.to_loc.lat, leg.to_loc.lon));
      });
      if (!pts.length) return { x: 430, y: 60, w: 190, h: 95 };

      let minX = Math.min(...pts.map((p) => p.x));
      let maxX = Math.max(...pts.map((p) => p.x));
      let minY = Math.min(...pts.map((p) => p.y));
      let maxY = Math.max(...pts.map((p) => p.y));

      const rawW = Math.max(maxX - minX, 1);
      const rawH = Math.max(maxY - minY, 1);
      const padX = Math.max(rawW * 0.32, 18);
      const padY = Math.max(rawH * 0.42, 12);

      minX -= padX;
      maxX += padX;
      minY -= padY;
      maxY += padY;

      let w = Math.max(maxX - minX, 130);
      let h = Math.max(maxY - minY, 65);

      // Preserve 2:1 aspect ratio
      const targetAspect = 2.0;
      if (w / h > targetAspect) {
        const newH = w / targetAspect;
        const diff = (newH - h) / 2;
        minY -= diff;
        h = newH;
      } else {
        const newW = h * targetAspect;
        const diff = (newW - w) / 2;
        minX -= diff;
        w = newW;
      }

      // Clamp to world bounds
      w = Math.min(w, 1000);
      h = Math.min(h, 500);
      minX = Math.max(0, Math.min(1000 - w, minX));
      minY = Math.max(0, Math.min(500 - h, minY));

      return { x: minX, y: minY, w, h };
    }

    function renderFlightMap(animateLastLeg = false) {
      const svg = document.getElementById('flight-map-svg');
      const routesGroup = document.getElementById('map-routes');
      const pinsGroup = document.getElementById('map-pins');
      const labelsGroup = document.getElementById('map-labels');
      if (!svg || !routesGroup || !pinsGroup || !labelsGroup) return;

      const legs = getLegs();
      const visibleCount = Math.min(revealedLegCount, legs.length);
      const visibleLegs = legs.slice(0, visibleCount);

      // Update accessible SVG description
      const descEl = document.getElementById('flight-map-desc');
      if (descEl) {
        descEl.textContent = tr(
          'cf_map_aria',
          `Interactive chronological career flight map showing ${visibleCount} of ${legs.length} transfer legs`,
          { revealed: visibleCount, total: legs.length }
        );
      }

      // Auto-frame SVG viewBox to active revealed coordinates
      const vb = computeAutoViewBox(visibleLegs);
      svg.setAttribute(
        'viewBox',
        `${vb.x.toFixed(1)} ${vb.y.toFixed(1)} ${vb.w.toFixed(1)} ${vb.h.toFixed(1)}`
      );

      // Scale visual elements proportionally to current zoom level
      const scale = vb.w / 180;
      const pinR = Math.max(1.1, 2.0 * scale);
      const fontSize = Math.max(2.1, 3.8 * scale);

      routesGroup.innerHTML = '';
      pinsGroup.innerHTML = '';
      labelsGroup.innerHTML = '';

      const reduced = prefersReducedMotion();
      const stops = [];

      visibleLegs.forEach((leg, idx) => {
        const p1 = projectLatLon(leg.from_loc.lat, leg.from_loc.lon);
        const p2 = projectLatLon(leg.to_loc.lat, leg.to_loc.lon);
        if (idx === 0 || leg.from_club !== visibleLegs[idx - 1].to_club) {
          stops.push({
            x: p1.x,
            y: p1.y,
            city: leg.from_loc.city || leg.from_club,
            flag: leg.from_loc.flag || '',
            isOrigin: idx === 0,
            isActive: false,
          });
        }
        stops.push({
          x: p2.x,
          y: p2.y,
          city: leg.to_loc.city || leg.to_club,
          flag: leg.to_loc.flag || '',
          isOrigin: false,
          isActive: idx === visibleCount - 1,
        });

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const distPx = Math.hypot(dx, dy);
        const isCar = leg.travel_method === 'car';

        // Compute quadratic Bézier control point curving gently upward
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        const arcLift = isCar
          ? Math.min(distPx * 0.14, 6 * scale)
          : Math.min(distPx * 0.28, 28 * scale);
        const ctrlX = midX;
        const ctrlY = midY - arcLift;

        const pathD = `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} Q ${ctrlX.toFixed(2)} ${ctrlY.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
        const isNewest = animateLastLeg && idx === visibleCount - 1 && !reduced;

        const arcEl = createSvgEl('path', {
          d: pathD,
          class: isCar ? 'cf-arc-drive' : 'cf-arc-flight',
        });

        if (isNewest && !isCar) {
          const approxLen = Math.max(20, Math.round(distPx * 1.35));
          arcEl.style.setProperty('--cf-arc-len', String(approxLen));
          arcEl.setAttribute('stroke-dasharray', String(approxLen));
          arcEl.setAttribute('stroke-dashoffset', String(approxLen));
          arcEl.classList.add('cf-arc-animate');
        }
        routesGroup.appendChild(arcEl);

        // Travel mode badge at quadratic midpoint (t = 0.5)
        const bx = 0.25 * p1.x + 0.5 * ctrlX + 0.25 * p2.x;
        const by = 0.25 * p1.y + 0.5 * ctrlY + 0.25 * p2.y;
        const iconText = createSvgEl('text', {
          x: bx.toFixed(2),
          y: (by - 1.2 * scale).toFixed(2),
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          'font-size': (fontSize * 1.15).toFixed(2),
        });
        iconText.textContent = isCar ? '🚗' : '✈️';
        routesGroup.appendChild(iconText);
      });

      // Deduplicate nearby labels so pins in the same city do not collide
      const placedLabels = [];
      stops.forEach((stop, sIdx) => {
        if (stop.isActive && !reduced) {
          pinsGroup.appendChild(
            createSvgEl('circle', {
              cx: stop.x.toFixed(2),
              cy: stop.y.toFixed(2),
              r: (pinR * 1.35).toFixed(2),
              fill: 'none',
              stroke: 'var(--cf-pin-active)',
              'stroke-width': (0.9 * scale).toFixed(2),
              class: 'cf-pin-pulse',
            })
          );
        }

        pinsGroup.appendChild(
          createSvgEl('circle', {
            cx: stop.x.toFixed(2),
            cy: stop.y.toFixed(2),
            r: (stop.isActive ? pinR * 1.2 : pinR).toFixed(2),
            fill: stop.isActive ? 'var(--cf-pin-active)' : 'var(--cf-pin-fill)',
            stroke: '#ffffff',
            'stroke-width': (0.75 * scale).toFixed(2),
          })
        );

        // Avoid overlapping identical-city labels
        let labelOffsetY = sIdx % 2 === 0 ? -pinR * 2.1 : pinR * 3.1;
        const tooClose = placedLabels.some(
          (pl) => Math.hypot(pl.x - stop.x, pl.y - stop.y) < 10 * scale
        );
        if (tooClose) {
          labelOffsetY = -labelOffsetY * 1.35;
        }
        placedLabels.push({ x: stop.x, y: stop.y });

        const labelStr = `${stop.flag ? `${stop.flag} ` : ''}${stop.city}`;
        const approxW = Math.max(labelStr.length * fontSize * 0.56 + 4 * scale, 14 * scale);
        const boxH = fontSize * 1.55;
        const lx = Math.max(
          vb.x + approxW / 2 + 2 * scale,
          Math.min(vb.x + vb.w - approxW / 2 - 2 * scale, stop.x)
        );
        const ly = Math.max(
          vb.y + boxH + 1 * scale,
          Math.min(vb.y + vb.h - boxH - 1 * scale, stop.y + labelOffsetY)
        );

        labelsGroup.appendChild(
          createSvgEl('rect', {
            x: (lx - approxW / 2).toFixed(2),
            y: (ly - boxH / 2).toFixed(2),
            width: approxW.toFixed(2),
            height: boxH.toFixed(2),
            rx: (1.6 * scale).toFixed(2),
            fill: 'var(--cf-label-bg)',
            stroke: stop.isActive ? 'var(--cf-pin-active)' : 'var(--cf-label-border)',
            'stroke-width': (0.55 * scale).toFixed(2),
          })
        );

        const txt = createSvgEl('text', {
          x: lx.toFixed(2),
          y: (ly + fontSize * 0.08).toFixed(2),
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          'font-size': fontSize.toFixed(2),
          'font-family': 'Plus Jakarta Sans, system-ui, sans-serif',
          'font-weight': stop.isActive ? '700' : '600',
          fill: 'var(--cf-label-text)',
        });
        txt.textContent = labelStr;
        labelsGroup.appendChild(txt);
      });

      // Update counters & odometer
      const revEl = document.getElementById('revealed-legs-counter');
      const totEl = document.getElementById('total-legs-counter');
      if (revEl) revEl.textContent = String(visibleCount);
      if (totEl) totEl.textContent = String(legs.length);
      animateOdometer(computeRevealedDistanceKm(visibleCount), !animateLastLeg);
    }

    // ── Chronological Flight Log Cards ────────────────────────
    function renderFlightLog(animateNewest = false) {
      const container = document.getElementById('flight-legs-container');
      if (!container) return;
      const legs = getLegs();
      const visibleCount = Math.min(revealedLegCount, legs.length);

      const cards = [];
      for (let i = 0; i < legs.length; i++) {
        const leg = legs[i];
        const unlocked = i < visibleCount || gameOver;
        if (unlocked) {
          const isCar = leg.travel_method === 'car';
          const modeLabel = isCar
            ? tr('cf_travel_drive', 'Domestic Drive')
            : tr('cf_travel_flight', 'Flight');
          const modeIcon = isCar
            ? '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 17H3v-5l2-5h14l2 5v5h-2"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="17.5" r="2.5"/></svg>'
            : '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg>';
          const fromCity = escapeHtml(leg.from_loc?.city || leg.from_club);
          const toCity = escapeHtml(leg.to_loc?.city || leg.to_club);
          const fromFlag = escapeHtml(leg.from_loc?.flag || '');
          const toFlag = escapeHtml(leg.to_loc?.flag || '');
          const fromClub = escapeHtml(leg.from_club);
          const toClub = escapeHtml(leg.to_club);
          const legKm = formatKm(leg.distance_km);
          const animClass = animateNewest && i === visibleCount - 1 ? 'fa-reveal-slot' : '';

          const hintPills = [];
          if (showSeasonHint && leg.season) {
            hintPills.push(
              `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent/10 border border-accent/30 text-accent text-[11px] font-mono font-bold">${escapeHtml(leg.season)}</span>`
            );
          }
          if (showFeeHint) {
            hintPills.push(
              `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-[11px] font-mono font-bold">${escapeHtml(formatFee(leg.fee))}</span>`
            );
          }

          cards.push(`
            <div class="bg-surface border border-accent/25 rounded-xl px-3.5 py-2.5 shadow-sm ${animClass}" data-leg-index="${i}">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="inline-flex items-center justify-center w-6 h-6 rounded-md bg-accent/15 text-accent font-mono text-xs font-bold shrink-0">${i + 1}</span>
                  <div class="min-w-0">
                    <div class="text-sm font-bold text-on-background truncate">
                      <span>${fromFlag} ${fromCity}</span>
                      <span class="text-accent mx-1" aria-hidden="true">→</span>
                      <span>${toFlag} ${toCity}</span>
                    </div>
                    <div class="text-[11px] font-mono text-on-surface-variant truncate">
                      ${fromClub} → ${toClub}
                    </div>
                  </div>
                </div>
                <div class="text-right shrink-0">
                  <div class="inline-flex items-center gap-1 text-xs font-mono font-bold ${isCar ? 'text-amber-800 dark:text-amber-300' : 'text-accent'}">
                    ${modeIcon}
                    <span>${legKm} ${escapeHtml(tr('cf_odometer_unit', 'km'))}</span>
                  </div>
                  <div class="text-[10px] font-mono uppercase tracking-wider text-on-surface-variant">${escapeHtml(modeLabel)}</div>
                </div>
              </div>
              ${hintPills.length ? `<div class="flex flex-wrap items-center gap-1.5 mt-2 pt-2 border-t border-white/10">${hintPills.join('')}</div>` : ''}
            </div>
          `);
        } else {
          cards.push(`
            <div class="bg-surface/40 border border-dashed border-white/15 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 opacity-70" data-leg-locked="${i}">
              <div class="flex items-center gap-2 min-w-0">
                <span class="inline-flex items-center justify-center w-6 h-6 rounded-md bg-white/5 text-on-surface-variant font-mono text-xs font-bold shrink-0">${i + 1}</span>
                <span class="text-xs font-mono text-on-surface-variant truncate">${escapeHtml(tr('cf_locked_leg', 'Next flight leg unlocks on next miss'))}</span>
              </div>
              <span class="material-symbols-outlined text-sm text-on-surface-variant shrink-0" aria-hidden="true">lock</span>
            </div>
          `);
        }
      }
      container.innerHTML = cards.join('');
    }

    function syncHintButtons() {
      const sBtn = document.getElementById('hint-season-btn');
      const sLbl = document.getElementById('hint-season-label');
      const fBtn = document.getElementById('hint-fee-btn');
      const fLbl = document.getElementById('hint-fee-label');
      if (sBtn) sBtn.setAttribute('aria-pressed', showSeasonHint ? 'true' : 'false');
      if (sLbl) {
        sLbl.textContent = showSeasonHint
          ? tr('cf_hint_season_active', 'Seasons Shown')
          : tr('cf_hint_season_btn', 'Season Hint');
      }
      if (fBtn) fBtn.setAttribute('aria-pressed', showFeeHint ? 'true' : 'false');
      if (fLbl) {
        fLbl.textContent = showFeeHint
          ? tr('cf_hint_fee_active', 'Fees Shown')
          : tr('cf_hint_fee_btn', 'Fee Hint');
      }
    }

    function revealMysteryPlayerUI(animateReveal = false) {
      const name = String(activeGameData?.player_name || '').trim();
      const displayEl = document.getElementById('mystery-player-display');
      if (displayEl) {
        if (
          typeof FootyUI !== 'undefined' &&
          typeof FootyUI.renderPlayerProfileLink === 'function'
        ) {
          displayEl.innerHTML = FootyUI.renderPlayerProfileLink(name, activeGameData?.player_id);
        } else {
          displayEl.textContent = name;
        }
        displayEl.classList.add('text-accent');
        displayEl.classList.toggle('fa-reveal-hero', Boolean(animateReveal));
      }

      const metaBar = document.getElementById('mystery-player-meta-bar');
      const metaText = document.getElementById('mystery-player-meta-text');
      const routeCount = document.getElementById('mystery-player-route-count');
      if (metaBar && metaText) {
        const nat =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.translateNationality === 'function'
            ? FootyI18n.translateNationality(activeGameData?.nationality || '')
            : activeGameData?.nationality || '';
        const pos =
          typeof FootyI18n !== 'undefined' && typeof FootyI18n.translatePosition === 'function'
            ? FootyI18n.translatePosition(activeGameData?.position || '')
            : activeGameData?.position || '';
        const flag = activeGameData?.nationality_flag || '';
        metaText.textContent = [flag ? `${flag} ${nat}` : nat, pos].filter(Boolean).join(' · ');
        if (routeCount) {
          routeCount.textContent = `${formatKm(activeGameData?.total_distance_km || 0)} ${tr('cf_odometer_unit', 'km')}`;
        }
        metaBar.classList.remove('hidden');
      }

      const modalSummary = document.getElementById('modal-route-summary');
      if (modalSummary) {
        const legs = getLegs();
        modalSummary.textContent = `${legs.length} ${tr('cf_route_legs_unit', 'legs')} · ${formatKm(activeGameData?.total_distance_km || 0)} ${tr('cf_odometer_unit', 'km')}`;
      }
      return name;
    }

    function generateEmojiGrid(won, livesLeft) {
      const legs = getLegs();
      const routeIcons = legs.map((l) => (l.travel_method === 'car' ? '🚗' : '✈️')).join(' ');
      const misses = Math.max(0, INITIAL_LIVES - livesLeft);
      const guessesRow = '🟥'.repeat(Math.min(misses, INITIAL_LIVES)) + (won ? '🟩' : '');
      return `${routeIcons}\n${guessesRow}`;
    }

    // ── Persistence Lifecycle (footy_v2_career_flight + Apps Script telemetry) ──
    const persistence = FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: GAME_ID,
      puzzleNum: () => puzzleNum,
      isBackInTime: () => isBackInTime,
      maxBackDays: () => maxBackDays,
      isCustomPuzzle: () => isCustomPuzzle,
      isGameOver: () => gameOver,
      buildState: () => ({
        revealedLegCount,
        showSeasonHint,
        showFeeHint,
        wrongGuessesList,
        guessHistory,
        lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
      }),
      onRestoreInProgress: (saved) => {
        const totalLegs = Math.max(1, getLegs().length);
        if (typeof saved.revealedLegCount === 'number') {
          revealedLegCount = Math.max(1, Math.min(totalLegs, saved.revealedLegCount));
        }
        showSeasonHint = Boolean(saved.showSeasonHint);
        showFeeHint = Boolean(saved.showFeeHint);
        if (Array.isArray(saved.guessHistory)) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(saved.guessHistory)
            : saved.guessHistory.slice(-40);
        }
        if (Array.isArray(saved.wrongGuessesList)) {
          wrongGuessesList = saved.wrongGuessesList
            .filter((g) => g && (typeof g === 'string' || typeof g.name === 'string'))
            .map((g) =>
              typeof g === 'string'
                ? { name: g, player_id: null }
                : { name: g.name, player_id: g.player_id != null ? g.player_id : null }
            );
          wrongGuessesList.forEach((g) => wrongGuessesCtrl?.add(g.player_id != null ? g : g.name));
        }
        if (typeof saved.lives === 'number' && livesCtrl) {
          livesCtrl.set(saved.lives);
        }
        syncHintButtons();
        renderFlightMap(false);
        renderFlightLog(false);
      },
      onAlreadyPlayed: (res, { isRestore, stats, bitLinks }) => {
        gameOver = true;
        isWon = Boolean(res.won || res.outcome === 'win');
        revealedLegCount = Math.max(1, getLegs().length);
        if (Array.isArray(res.guessHistory)) {
          guessHistory = FootyEngineKit.normalizeGuessHistory
            ? FootyEngineKit.normalizeGuessHistory(res.guessHistory)
            : res.guessHistory.slice(-40);
        }
        renderFlightMap(false);
        renderFlightLog(false);
        document.getElementById('fa-guess-panel')?.classList.add('hidden');
        document.getElementById('give-up-btn')?.classList.add('hidden');
        document.getElementById('reopen-modal-btn')?.classList.remove('hidden');

        const pName = revealMysteryPlayerUI(false);
        const totalKmStr = formatKm(activeGameData?.total_distance_km || 0);
        const livesLeft =
          typeof res.lives === 'number' ? res.lives : livesCtrl ? livesCtrl.get() : 0;

        lastResultModalOpts = {
          isRestore,
          gameId: GAME_ID,
          puzzleNum,
          won: isWon,
          outcome: res.outcome || (isWon ? 'win' : 'loss'),
          score: res.score,
          maxScore: INITIAL_LIVES,
          lives: livesLeft,
          initialLives: INITIAL_LIVES,
          streak: stats.streak || 0,
          targetName: pName,
          targetType: 'player',
          extraText: pName,
          extraPlayerId: activeGameData?.player_id ?? null,
          extraPlayerName: pName,
          totalDistanceKm: activeGameData?.total_distance_km || 0,
          customEmojiGrid: generateEmojiGrid(isWon, livesLeft),
          guessHistory,
          title: isWon
            ? tr('cf_win_title', 'TOUCHDOWN!')
            : tr('top10_game_over_title', 'GAME OVER'),
          message: isWon
            ? tr(
                'cf_win_msg',
                `You identified ${pName} across ${totalKmStr} km with ${livesLeft} lives left!`,
                { player: pName, km: totalKmStr, lives: livesLeft }
              )
            : tr(
                'cf_loss_msg',
                `The mystery footballer was ${pName} (${totalKmStr} km total career route).`,
                { player: pName, km: totalKmStr }
              ),
          backInTimeLinks: bitLinks,
        };
        modal.show(lastResultModalOpts);
      },
    });

    // ── Core Gameplay Actions ─────────────────────────────────
    function endGame(won) {
      if (gameOver) return;
      gameOver = true;
      isWon = Boolean(won);

      const legs = getLegs();
      revealedLegCount = Math.max(1, legs.length);
      renderFlightMap(false);
      renderFlightLog(false);

      document.getElementById('fa-guess-panel')?.classList.add('hidden');
      document.getElementById('give-up-btn')?.classList.add('hidden');
      document.getElementById('reopen-modal-btn')?.classList.remove('hidden');

      const livesLeft = livesCtrl ? livesCtrl.get() : 0;
      const finalScore = isWon ? Math.max(1, livesLeft) : 0;
      const outcome = isWon ? 'win' : 'loss';
      const pName = revealMysteryPlayerUI(true);
      const totalKmStr = formatKm(activeGameData?.total_distance_km || 0);

      if (typeof persistence.clear === 'function') persistence.clear();
      const stats = storage.recordResult(
        puzzleNum,
        isWon,
        finalScore,
        INITIAL_LIVES,
        isBackInTime,
        outcome,
        { guessHistory }
      );
      const bitLinks =
        typeof FootyUI.buildBackInTimeLinks === 'function'
          ? FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum)
          : [];

      lastResultModalOpts = {
        gameId: GAME_ID,
        puzzleNum,
        won: isWon,
        outcome,
        score: finalScore,
        maxScore: INITIAL_LIVES,
        lives: livesLeft,
        initialLives: INITIAL_LIVES,
        streak: stats.streak || 0,
        targetName: pName,
        targetType: 'player',
        extraText: pName,
        extraPlayerId: activeGameData?.player_id ?? null,
        extraPlayerName: pName,
        totalDistanceKm: activeGameData?.total_distance_km || 0,
        customEmojiGrid: generateEmojiGrid(isWon, livesLeft),
        guessHistory,
        title: isWon ? tr('cf_win_title', 'TOUCHDOWN!') : tr('top10_game_over_title', 'GAME OVER'),
        message: isWon
          ? tr(
              'cf_win_msg',
              `You identified ${pName} across ${totalKmStr} km with ${livesLeft} lives left!`,
              { player: pName, km: totalKmStr, lives: livesLeft }
            )
          : tr(
              'cf_loss_msg',
              `The mystery footballer was ${pName} (${totalKmStr} km total career route).`,
              { player: pName, km: totalKmStr }
            ),
        backInTimeLinks: bitLinks,
      };
      modal.show(lastResultModalOpts);
    }

    function showError(msg) {
      if (FootyUI && typeof FootyUI.announce === 'function') {
        FootyUI.announce(msg, { politeness: 'assertive' });
      }
      const errEl = document.getElementById('error-message');
      if (!errEl) return;
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
      setTimeout(() => errEl.classList.add('hidden'), 3200);
    }

    function handleGuess() {
      if (gameOver || !activeGameData) return;
      const input = document.getElementById('guess-input');
      const selected = dropdown?.getSelected?.();

      if (!selected || !selected.Name) {
        showError(
          tr('cf_select_player_error', 'Please select a footballer from the autocomplete dropdown.')
        );
        return;
      }

      const alreadyTried = wrongGuessesList.some((g) => FootyUI.isPlayerMatch(g, selected));
      if (alreadyTried) {
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: selected.Name,
            isCorrect: false,
            isDuplicate: true,
            step: revealedLegCount,
            target: activeGameData.player_name,
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
            score: 0,
            maxScore: INITIAL_LIVES,
          });
        }
        showError(
          tr('cf_already_guessed', `You already guessed ${selected.Name}!`, {
            name: selected.Name,
          })
        );
        if (input) input.value = '';
        dropdown?.clearSelection?.();
        return;
      }

      const targetObj = {
        Name: activeGameData.player_name,
        name: activeGameData.player_name,
        player_id: activeGameData.player_id,
      };
      const matched = FootyUI.isPlayerMatch(selected, targetObj);

      if (input) input.value = '';
      dropdown?.clearSelection?.();
      document.getElementById('error-message')?.classList.add('hidden');

      if (matched) {
        const livesLeft = livesCtrl ? livesCtrl.get() : INITIAL_LIVES;
        if (typeof FootyUI.trackGuess === 'function') {
          FootyUI.trackGuess({
            guess: selected.Name,
            isCorrect: true,
            step: revealedLegCount,
            target: activeGameData.player_name,
            lives: livesLeft,
            score: Math.max(1, livesLeft),
            maxScore: INITIAL_LIVES,
          });
        } else if (typeof FootyUI?.playSfx === 'function') {
          FootyUI.playSfx('correct');
        }
        recordTimelineStep({ type: 'correct', label: selected.Name });
        endGame(true);
        return;
      }

      // Wrong guess: deduct 1 life & unlock next chronological leg
      const wrongEntry = {
        name: selected.Name,
        player_id: selected.player_id ?? null,
      };
      wrongGuessesList.push(wrongEntry);
      wrongGuessesCtrl?.add(wrongEntry.player_id != null ? wrongEntry : wrongEntry.name);
      recordTimelineStep({ type: 'wrong', label: selected.Name });

      const hasLivesCtrl = Boolean(livesCtrl && typeof livesCtrl.lose === 'function');
      const remaining = hasLivesCtrl ? livesCtrl.lose() : 0;
      if (typeof FootyUI.trackGuess === 'function') {
        FootyUI.trackGuess({
          guess: selected.Name,
          isCorrect: false,
          step: revealedLegCount,
          target: activeGameData.player_name,
          lives: remaining,
          score: 0,
          maxScore: INITIAL_LIVES,
        });
      } else if (!hasLivesCtrl && typeof FootyUI?.playSfx === 'function') {
        FootyUI.playSfx('wrong');
      }
      if (remaining <= 0) {
        endGame(false);
        return;
      }

      const legs = getLegs();
      if (revealedLegCount < legs.length) {
        revealedLegCount += 1;
        const unlockedLeg = legs[revealedLegCount - 1];
        renderFlightMap(true);
        renderFlightLog(true);
        if (typeof FootyUI?.toast === 'function') {
          FootyUI.toast(
            tr(
              'cf_wrong_unlock',
              `Miss! Unlocked Leg ${revealedLegCount}: ${unlockedLeg.from_loc?.city || unlockedLeg.from_club} → ${unlockedLeg.to_loc?.city || unlockedLeg.to_club} (${formatKm(unlockedLeg.distance_km)} km).`,
              {
                num: revealedLegCount,
                from: unlockedLeg.from_loc?.city || unlockedLeg.from_club,
                to: unlockedLeg.to_loc?.city || unlockedLeg.to_club,
                km: formatKm(unlockedLeg.distance_km),
              }
            ),
            'info'
          );
        }
      } else if (typeof FootyUI?.toast === 'function') {
        FootyUI.toast(
          tr(
            'cf_wrong_no_more_legs',
            `Not ${selected.Name}! All flight legs are visible — ${remaining} lives left.`,
            { name: selected.Name, lives: remaining }
          ),
          'warning'
        );
      }

      persistence.save();
    }

    function setupEvents() {
      document.getElementById('submit-btn')?.addEventListener('click', handleGuess);
      document.getElementById('guess-input')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const list = document.getElementById('autocomplete-list');
          if (!list || list.classList.contains('hidden')) {
            e.preventDefault();
            handleGuess();
          }
        }
      });

      document.getElementById('hint-season-btn')?.addEventListener('click', () => {
        showSeasonHint = !showSeasonHint;
        if (showSeasonHint && typeof FootyUI.trackHint === 'function') {
          FootyUI.trackHint({
            hintType: 'season',
            hintText: 'seasons',
            step: revealedLegCount,
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          });
        }
        syncHintButtons();
        renderFlightLog(false);
        if (!gameOver) persistence.save();
      });

      document.getElementById('hint-fee-btn')?.addEventListener('click', () => {
        showFeeHint = !showFeeHint;
        if (showFeeHint && typeof FootyUI.trackHint === 'function') {
          FootyUI.trackHint({
            hintType: 'fee',
            hintText: 'fees',
            step: revealedLegCount,
            lives: livesCtrl ? livesCtrl.get() : INITIAL_LIVES,
          });
        }
        syncHintButtons();
        renderFlightLog(false);
        if (!gameOver) persistence.save();
      });

      FootyEngineKit.bindGiveUpButton({
        gameId: GAME_ID,
        storage,
        isBackInTime,
        isGameOver: () => gameOver,
        getScore: () => 0,
        messageKey: 'give_up_confirm',
        messageFallback:
          'Are you sure you want to give up this match? Your current score will be recorded.',
        getHintAction: () => {
          if (!showSeasonHint) {
            const seasonBtn = document.getElementById('hint-season-btn');
            if (seasonBtn) return () => seasonBtn.click();
          }
          if (!showFeeHint) {
            const feeBtn = document.getElementById('hint-fee-btn');
            if (feeBtn) return () => feeBtn.click();
          }
          return null;
        },
        onConfirm: () => {
          if (typeof FootyUI.trackGiveUp === 'function') {
            FootyUI.trackGiveUp({
              step: revealedLegCount,
              target: activeGameData?.player_name || '',
              lives: livesCtrl ? livesCtrl.get() : 0,
              score: 0,
              maxScore: INITIAL_LIVES,
            });
          }
          if (livesCtrl) livesCtrl.set(0, { silent: true });
          endGame(false);
        },
      });

      document.getElementById('reopen-modal-btn')?.addEventListener('click', () => {
        if (gameOver && modal && typeof modal.show === 'function' && lastResultModalOpts) {
          modal.show({ ...lastResultModalOpts, isRestore: true });
        }
      });
    }

    function migrateLegacyCareerFlightStorage() {
      if (typeof localStorage === 'undefined') return;
      const STORAGE_KEY = 'footy_v2_career_flight';
      const IP_KEY = `${STORAGE_KEY}_inprogress`;
      const LEGACY_LAUNCH_UTC = Date.UTC(2026, 6, 27);
      const NEW_LAUNCH_STR = '2026-12-23';
      const LEGACY_OFFSET = 149; // 2026-12-23 minus 2026-07-27
      const legacyDateForNum = (n) => {
        const d = new Date(LEGACY_LAUNCH_UTC + (n - 1) * 86400000);
        return d.toISOString().slice(0, 10);
      };
      const newNumForDate = (dateStr) => {
        if (typeof FootyUI?.getGamePuzzleNum === 'function') {
          return FootyUI.getGamePuzzleNum(GAME_ID, dateStr);
        }
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
        if (!m) return 0;
        const diff = Math.floor(
          (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(2026, 11, 23)) / 86400000
        );
        return diff >= 0 ? diff + 1 : 0;
      };

      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (
            parsed &&
            typeof parsed === 'object' &&
            parsed.history &&
            typeof parsed.history === 'object'
          ) {
            let changed = false;
            const nextHist = {};
            for (const [k, v] of Object.entries(parsed.history)) {
              if (!v || typeof v !== 'object') {
                nextHist[k] = v;
                continue;
              }
              const isArch = k.startsWith('bit_');
              const n = Number(isArch ? k.slice(4) : k);
              if (
                Number.isInteger(n) &&
                n >= 150 &&
                typeof v.date === 'string' &&
                v.date >= NEW_LAUNCH_STR
              ) {
                if (!isArch && legacyDateForNum(n) === v.date) {
                  const mapped = newNumForDate(v.date);
                  if (mapped > 0 && mapped !== n) {
                    const nk = String(mapped);
                    if (!parsed.history[nk]) nextHist[nk] = v;
                    if (Number(parsed.lastPuzzleNum) === n) parsed.lastPuzzleNum = mapped;
                    changed = true;
                    continue;
                  }
                } else if (isArch && v.date < '2027-05-01') {
                  const mapped = n - LEGACY_OFFSET;
                  const nk = `bit_${mapped}`;
                  if (mapped >= 1 && !parsed.history[nk]) {
                    nextHist[nk] = v;
                    changed = true;
                    continue;
                  }
                }
              }
              nextHist[k] = v;
            }
            if (changed) {
              parsed.history = nextHist;
              FootyEngineKit.writeJsonStorage(STORAGE_KEY, parsed, GAME_ID);
            }
          }
        }
      } catch (_) {}

      try {
        const rawIp = localStorage.getItem(IP_KEY);
        if (rawIp) {
          const ip = JSON.parse(rawIp);
          if (
            ip &&
            typeof ip === 'object' &&
            Number(ip.puzzleNum) >= 150 &&
            typeof ip.date === 'string' &&
            ip.date >= NEW_LAUNCH_STR &&
            legacyDateForNum(Number(ip.puzzleNum)) === ip.date
          ) {
            const mapped = newNumForDate(ip.date);
            if (mapped > 0 && mapped !== Number(ip.puzzleNum)) {
              FootyEngineKit.writeJsonStorage(IP_KEY, { ...ip, puzzleNum: mapped }, GAME_ID);
            }
          }
        }
      } catch (_) {}
    }

    // ── Boot ──────────────────────────────────────────────────
    FootyEngineKit.onReady(() => {
      migrateLegacyCareerFlightStorage();
      const ui = FootyEngineKit.createStandardUI({
        gameId: GAME_ID,
        accentColor: ACCENT_HEX,
        wrongGuesses: true,
        lives: {
          initial: INITIAL_LIVES,
          isGameOver: () => gameOver,
          onDead: () => {
            if (!gameOver) endGame(false);
          },
        },
        modal: {
          extraInfoId: 'modal-player-name',
          gifContainerId: 'modal-gif-container',
          gifId: 'modal-gif',
        },
        dayNavigation: {
          gameId: GAME_ID,
          puzzleNum,
          dayOffset,
          maxBackDays,
          isBackInTime,
        },
      });

      storage = ui.storage;
      wrongGuessesCtrl = ui.wrongGuesses;
      livesCtrl = ui.livesCtrl;
      modal = ui.modal;

      dropdown = new FootyUI.FootyDropdown({
        catalogType: 'players',
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: allPlayersList,
        maxResults: 25,
        labelFn: (p) => p.Name,
        isUsedFn: (p) => Boolean(p && wrongGuessesList.some((g) => FootyUI.isPlayerMatch(g, p))),
      });

      FootyUI.initGameNote(gameNote);

      renderStaticWorldMap();
      syncHintButtons();
      renderFlightMap(false);
      renderFlightLog(false);
      setupEvents();
      FootyUI.initLanguageSwitcher();
      FootyUI.initGameSuggestions();
      persistence.hydrate();
    });
  }
);
