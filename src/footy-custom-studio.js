/* global window, document, location, navigator, URLSearchParams, setTimeout */
/* Custom Puzzle Studio — Stateless URL-Encoded Puzzle Builder
 * Supports: club_connect, played_with, transfer_destination
 * Bound to FootyCatalog & FootyDropdown for verified players and clubs.
 */
import {
  encodeCustomPuzzlePayload,
  sanitizeCustomText,
} from './footy-ui/js/custom-puzzle-codec.js';

(function () {
  'use strict';

  const root = typeof document !== 'undefined' && document.getElementById('cps-studio-root');
  if (!root) return;

  const isEs =
    (document.documentElement.lang || '').toLowerCase().startsWith('es') ||
    (typeof location !== 'undefined' && /^\/es(?:\/|$)/i.test(location.pathname || ''));
  const isPt =
    !isEs &&
    ((document.documentElement.lang || '').toLowerCase().startsWith('pt') ||
      (typeof location !== 'undefined' && /^\/pt(?:\/|$)/i.test(location.pathname || '')));

  const T = isEs
    ? {
        modes: {
          club_connect: {
            title: 'Conexión de Clubes',
            desc: '1 club misterioso + 5 futbolistas',
            icon: '🛡️',
          },
          played_with: {
            title: 'Jugó Con',
            desc: '1 jugador misterioso + 5 compañeros',
            icon: '🤝',
          },
          transfer_destination: {
            title: 'Destino de Fichaje',
            desc: '1 jugador + 3 a 6 fichajes seguidos',
            icon: '🧭',
          },
        },
        buildTitle: 'Construye Tu Tablero',
        buildSubtitle: 'Todos los jugadores y clubes se validan con el catálogo oficial.',
        loadExample: 'Cargar Ejemplo',
        reset: 'Limpiar',
        previewTitle: 'Vista Previa',
        friendView: 'Vista Amigo',
        answerPeek: 'Ver Respuesta',
        customPuzzlePill: 'RETO PERSONALIZADO',
        byCreator: 'Por',
        anonymous: 'Anónimo',
        mysteryClubLabel: 'Club Misterioso (Respuesta oculta)',
        mysteryClubPlaceholder: 'Busca un club (ej. Real Madrid, Arsenal)...',
        mysteryPlayerLabel: 'Jugador Misterioso (Respuesta oculta)',
        mysteryPlayerPlaceholder: 'Busca un futbolista (ej. Luka Modric)...',
        featuredPlayerLabel: 'Jugador Protagonista',
        featuredPlayerPlaceholder: 'Busca el jugador de esta trayectoria...',
        connectedPlayersSection: '5 Jugadores Conectados (Pistas 1 a 5)',
        teammatesSection: '5 Compañeros de Equipo (Pistas 1 a 5)',
        careerPathSection: 'Trayectoria Cronológica (4 a 7 Clubes = 3 a 6 Fichajes)',
        playerPlaceholder: 'Escribe al menos 2 letras para buscar...',
        clubPlaceholder: 'Escribe para buscar un club...',
        optionalFromClub: 'Club anterior (opcional)',
        optionalSharedClub: 'Club en común (opcional)',
        optionalYear: 'Año (opc.)',
        addClubStep: '+ Añadir Club',
        remove: 'Quitar',
        verified: '✓ Verificado',
        selectFromList: 'Elige del catálogo',
        creatorSection: 'Atribución y Nota (Opcional)',
        creatorNameLabel: 'Tu Nombre (máx. 16)',
        creatorNamePlaceholder: 'Ej. Álex',
        noteLabel: 'Pista o Dedicatoria (máx. 60)',
        notePlaceholder: 'Ej. ¡A ver si aciertas este once clásico!',
        urlLengthLabel: 'Tamaño del enlace sin servidor',
        readyMsg: 'Tablero válido y listo para compartir.',
        copyLink: 'Copiar Enlace del Reto',
        copiedLink: '¡Enlace Copiado! ✓',
        whatsappShare: 'WhatsApp',
        nativeShare: 'Compartir',
        testPlay: 'Probar Reto',
        hiddenAnswer: '??? (Oculto para tu amigo)',
        mysteryClubKicker: 'CLUB MISTERIOSO A ADIVINAR',
        mysteryPlayerKicker: 'JUGADOR MISTERIOSO A ADIVINAR',
        careerKicker: 'TRAYECTORIA INVERSA A ADIVINAR',
        fromUnknown: '¿Desde qué club?',
        emptySlot: 'Sin seleccionar...',
        clubStepLabel: 'Club',
        clueLabel: 'Pista',
        teammateLabel: 'Compañero',
        errNeedClub: 'Selecciona un Club Misterioso verificado del catálogo.',
        errNeedPlayer: 'Selecciona un Jugador Misterioso verificado del catálogo.',
        errNeedFeatured: 'Selecciona el Jugador Protagonista verificado del catálogo.',
        errNeed5Players: 'Completa las 5 casillas de futbolistas desde el catálogo.',
        errDupPlayers: 'Cada casilla debe tener un futbolista distinto.',
        errAnswerInClues: 'El Jugador Misterioso no puede repetirse entre los compañeros.',
        errNeedMinClubs: 'Selecciona al menos 4 clubes (3 fichajes) en la trayectoria.',
        errConsecutiveClub: 'Dos clubes consecutivos en la trayectoria no pueden ser iguales.',
        errTooLong:
          'El enlace supera los 1.200 caracteres. Acorta la nota o los detalles opcionales.',
        waInvitePrefix: '🧩 ¡He creado un reto personalizado en Playmaker! ¿Puedes resolverlo?',
        boardCleared: 'Tablero limpiado.',
        exampleLoaded: 'Ejemplo cargado.',
        undo: 'Deshacer',
        dismiss: 'Cerrar',
      }
    : isPt
      ? {
          modes: {
            club_connect: {
              title: 'Conexão de Clubes',
              desc: '1 clube misterioso + 5 jogadores',
              icon: '🛡️',
            },
            played_with: {
              title: 'Jogou Com',
              desc: '1 jogador misterioso + 5 companheiros',
              icon: '🤝',
            },
            transfer_destination: {
              title: 'Destino da Transferência',
              desc: '1 jogador + 3 a 6 transferências',
              icon: '🧭',
            },
          },
          buildTitle: 'Monte Seu Tabuleiro',
          buildSubtitle: 'Todos os jogadores e clubes são validados pelo catálogo oficial.',
          loadExample: 'Carregar Exemplo',
          reset: 'Limpar',
          previewTitle: 'Prévia do Amigo',
          friendView: 'Visão Amigo',
          answerPeek: 'Ver Resposta',
          customPuzzlePill: 'DESAFIO PERSONALIZADO',
          byCreator: 'Por',
          anonymous: 'Anônimo',
          mysteryClubLabel: 'Clube Misterioso (Resposta oculta)',
          mysteryClubPlaceholder: 'Busque um clube (ex. Flamengo, Arsenal)...',
          mysteryPlayerLabel: 'Jogador Misterioso (Resposta oculta)',
          mysteryPlayerPlaceholder: 'Busque um jogador (ex. Luka Modric)...',
          featuredPlayerLabel: 'Jogador em Destaque',
          featuredPlayerPlaceholder: 'Busque o jogador desta trajetória...',
          connectedPlayersSection: '5 Jogadores Conectados (Pistas 1 a 5)',
          teammatesSection: '5 Companheiros de Equipe (Pistas 1 a 5)',
          careerPathSection: 'Trajetória Cronológica (4 a 7 Clubes = 3 a 6 Transferências)',
          playerPlaceholder: 'Digite ao menos 2 letras para buscar...',
          clubPlaceholder: 'Digite para buscar um clube...',
          optionalFromClub: 'Clube anterior (opcional)',
          optionalSharedClub: 'Clube em comum (opcional)',
          optionalYear: 'Ano (opc.)',
          addClubStep: '+ Adicionar Clube',
          remove: 'Remover',
          verified: '✓ Verificado',
          selectFromList: 'Escolha do catálogo',
          creatorSection: 'Crédito e Nota (Opcional)',
          creatorNameLabel: 'Seu Nome (máx. 16)',
          creatorNamePlaceholder: 'Ex. Lucas',
          noteLabel: 'Dica ou Nota (máx. 60)',
          notePlaceholder: 'Ex. Duvido acertar em 2 pistas!',
          urlLengthLabel: 'Tamanho do link sem servidor',
          readyMsg: 'Tabuleiro validado e pronto para compartilhar.',
          copyLink: 'Copiar Link do Desafio',
          copiedLink: 'Link Copiado! ✓',
          whatsappShare: 'WhatsApp',
          nativeShare: 'Compartilhar',
          testPlay: 'Testar Desafio',
          hiddenAnswer: '??? (Oculto para seu amigo)',
          mysteryClubKicker: 'CLUBE MISTERIOSO PARA ADIVINHAR',
          mysteryPlayerKicker: 'JOGADOR MISTERIOSO PARA ADIVINHAR',
          careerKicker: 'TRAJETÓRIA INVERSA PARA ADIVINHAR',
          fromUnknown: 'De qual clube?',
          emptySlot: 'Não selecionado...',
          clubStepLabel: 'Clube',
          clueLabel: 'Pista',
          teammateLabel: 'Companheiro',
          errNeedClub: 'Selecione um Clube Misterioso verificado do catálogo.',
          errNeedPlayer: 'Selecione um Jogador Misterioso verificado do catálogo.',
          errNeedFeatured: 'Selecione o Jogador em Destaque verificado do catálogo.',
          errNeed5Players: 'Preencha todos os 5 espaços de jogadores pelo catálogo.',
          errDupPlayers: 'Todos os 5 espaços devem ter jogadores diferentes.',
          errAnswerInClues: 'O Jogador Misterioso não pode repetir entre os companheiros.',
          errNeedMinClubs: 'Selecione ao menos 4 clubes (3 transferências) na trajetória.',
          errConsecutiveClub: 'Dois clubes consecutivos na trajetória não podem ser iguais.',
          errTooLong: 'O link excede 1.200 caracteres. Encurte a nota ou os detalhes opcionais.',
          waInvitePrefix:
            '🧩 Criei um desafio personalizado de futebol no Playmaker! Consegue resolver?',
          boardCleared: 'Tabuleiro limpo.',
          exampleLoaded: 'Exemplo carregado.',
          undo: 'Desfazer',
          dismiss: 'Fechar',
        }
      : {
          modes: {
            club_connect: {
              title: 'Club Connect',
              desc: '1 mystery club + 5 players',
              icon: '🛡️',
            },
            played_with: {
              title: 'Played With',
              desc: '1 mystery player + 5 teammates',
              icon: '🤝',
            },
            transfer_destination: {
              title: 'Transfer Destination',
              desc: '1 player + 3–6 sequential transfers',
              icon: '🧭',
            },
          },
          buildTitle: 'Build Your Board',
          buildSubtitle: 'Every player and club is verified against Playmaker’s official catalog.',
          loadExample: 'Load Example',
          reset: 'Reset',
          previewTitle: 'Live Friend Preview',
          friendView: 'Friend View',
          answerPeek: 'Answer Peek',
          customPuzzlePill: 'CUSTOM PUZZLE',
          byCreator: 'By',
          anonymous: 'Anonymous',
          mysteryClubLabel: 'Mystery Club (Hidden Answer)',
          mysteryClubPlaceholder: 'Search a club (e.g. Arsenal, Real Madrid)...',
          mysteryPlayerLabel: 'Mystery Player (Hidden Answer)',
          mysteryPlayerPlaceholder: 'Search a player (e.g. Luka Modric)...',
          featuredPlayerLabel: 'Featured Player',
          featuredPlayerPlaceholder: 'Search the player for this career path...',
          connectedPlayersSection: '5 Connected Players (Clues 1 to 5)',
          teammatesSection: '5 Teammates (Clues 1 to 5)',
          careerPathSection: 'Chronological Career Path (4–7 Clubs = 3–6 Transfers)',
          playerPlaceholder: 'Type at least 2 letters to search...',
          clubPlaceholder: 'Type to search a club...',
          optionalFromClub: 'From club (optional)',
          optionalSharedClub: 'Shared club (optional)',
          optionalYear: 'Year (opt.)',
          addClubStep: '+ Add Club',
          remove: 'Remove',
          verified: '✓ Verified',
          selectFromList: 'Pick from catalog',
          creatorSection: 'Creator Attribution & Note (Optional)',
          creatorNameLabel: 'Your Name (max 16)',
          creatorNamePlaceholder: 'e.g. Alex',
          noteLabel: 'Optional Hint / Note (max 60)',
          notePlaceholder: 'e.g. Bet you cannot guess this in 2 clues!',
          urlLengthLabel: 'Stateless link budget',
          readyMsg: 'Board verified and ready to share.',
          copyLink: 'Copy Puzzle Link',
          copiedLink: 'Link Copied! ✓',
          whatsappShare: 'WhatsApp',
          nativeShare: 'Share',
          testPlay: 'Test Play',
          hiddenAnswer: '??? (Hidden from friend)',
          mysteryClubKicker: 'MYSTERY CLUB TO GUESS',
          mysteryPlayerKicker: 'MYSTERY PLAYER TO GUESS',
          careerKicker: 'REVERSE CAREER PATH TO GUESS',
          fromUnknown: 'From which club?',
          emptySlot: 'Not selected yet...',
          clubStepLabel: 'Club',
          clueLabel: 'Clue',
          teammateLabel: 'Teammate',
          errNeedClub: 'Select a verified Mystery Club from the catalog.',
          errNeedPlayer: 'Select a verified Mystery Player from the catalog.',
          errNeedFeatured: 'Select a verified Featured Player from the catalog.',
          errNeed5Players: 'Fill all 5 player slots from the verified catalog.',
          errDupPlayers: 'All 5 player slots must be distinct players.',
          errAnswerInClues: 'The Mystery Player cannot also appear as one of the 5 teammates.',
          errNeedMinClubs: 'Select at least 4 verified clubs (3 transfers) in the career path.',
          errConsecutiveClub: 'Consecutive clubs in the career path cannot be identical.',
          errTooLong: 'Encoded link exceeds 1,200 characters. Shorten optional details or note.',
          waInvitePrefix:
            '🧩 I built a custom football trivia puzzle on Playmaker! Can you solve it?',
          boardCleared: 'Board cleared.',
          exampleLoaded: 'Example loaded.',
          undo: 'Undo',
          dismiss: 'Dismiss',
        };

  const EXAMPLES = {
    club_connect: {
      club: 'Arsenal FC',
      players: [
        { name: 'Thierry Henry', fromClub: 'Juventus', year: '1999' },
        { name: 'Dennis Bergkamp', fromClub: 'Inter Milan', year: '1995' },
        { name: 'Patrick Vieira', fromClub: 'AC Milan', year: '1996' },
        { name: 'Cesc Fabregas', fromClub: 'FC Barcelona', year: '2003' },
        { name: 'Bukayo Saka', fromClub: 'Arsenal U18', year: '2019' },
      ],
      note: isEs
        ? '¿Lo adivinas con 2 pistas?'
        : isPt
          ? 'Consegue acertar em 2 pistas?'
          : 'Can you spot this club in 2 clues?',
    },
    played_with: {
      mysteryPlayer: 'Luka Modric',
      teammates: [
        { name: 'Gareth Bale', club: 'Tottenham Hotspur' },
        { name: 'Cristiano Ronaldo', club: 'Real Madrid' },
        { name: 'Toni Kroos', club: 'Real Madrid' },
        { name: 'Karim Benzema', club: 'Real Madrid' },
        { name: 'Ivan Rakitic', club: 'Croatia' },
      ],
      note: isEs
        ? 'Leyenda del mediocampo'
        : isPt
          ? 'Lenda do meio-campo'
          : 'Midfield maestro edition',
    },
    transfer_destination: {
      player: 'Zlatan Ibrahimovic',
      clubs: [
        { name: 'Ajax Amsterdam', year: '' },
        { name: 'Juventus', year: '2004' },
        { name: 'Inter Milan', year: '2006' },
        { name: 'FC Barcelona', year: '2009' },
        { name: 'AC Milan', year: '2010' },
      ],
      note: isEs ? 'Trayectoria mítica' : isPt ? 'Trajetória histórica' : 'Iconic European tour',
    },
  };

  function getUI() {
    return typeof window !== 'undefined' ? window.FootyUI : null;
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normKey(str) {
    const ui = getUI();
    if (ui?.normalizeStr) return ui.normalizeStr(str);
    return String(str || '')
      .trim()
      .toLowerCase();
  }

  function emptyStateForMode(mode) {
    if (mode === 'club_connect') {
      return {
        club: { name: '', verified: false },
        players: Array.from({ length: 5 }, () => ({
          name: '',
          verified: false,
          fromClub: '',
          year: '',
        })),
      };
    }
    if (mode === 'played_with') {
      return {
        mysteryPlayer: { name: '', verified: false },
        teammates: Array.from({ length: 5 }, () => ({
          name: '',
          verified: false,
          club: '',
        })),
      };
    }
    return {
      player: { name: '', verified: false },
      clubs: Array.from({ length: 4 }, () => ({
        name: '',
        verified: false,
        year: '',
      })),
    };
  }

  const initialMode = (() => {
    try {
      const m = new URLSearchParams(location.search).get('mode');
      if (m === 'club_connect' || m === 'played_with' || m === 'transfer_destination') return m;
    } catch {
      // ignore invalid query strings
    }
    return 'club_connect';
  })();

  const state = {
    mode: initialMode,
    previewReveal: false,
    creatorName: '',
    note: '',
    boards: {
      club_connect: emptyStateForMode('club_connect'),
      played_with: emptyStateForMode('played_with'),
      transfer_destination: emptyStateForMode('transfer_destination'),
    },
  };

  const CHALLENGE_NAME_KEY = 'fa_challenge_name';

  function readSavedCreatorName() {
    try {
      const raw = window.localStorage?.getItem(CHALLENGE_NAME_KEY) || '';
      return sanitizeCustomText(raw, 16);
    } catch {
      return '';
    }
  }

  function saveCreatorName(val) {
    try {
      const clean = sanitizeCustomText(val, 16);
      if (clean) window.localStorage?.setItem(CHALLENGE_NAME_KEY, clean);
      else window.localStorage?.removeItem(CHALLENGE_NAME_KEY);
    } catch {
      // ignore storage errors
    }
  }

  function hydrateCreatorName() {
    state.creatorName = readSavedCreatorName();
  }

  function buildPayloadAndValidate() {
    const ui = getUI();
    const maxLen = ui?.CUSTOM_PUZZLE_MAX_ENCODED_LEN || 1200;
    const mode = state.mode;
    const b = state.boards[mode];
    const errors = [];
    let payload = null;

    if (mode === 'club_connect') {
      if (!b.club.verified || !b.club.name.trim()) {
        errors.push(T.errNeedClub);
      }
      const filled = b.players.filter((p) => p.verified && p.name.trim());
      if (filled.length < 5) {
        errors.push(T.errNeed5Players);
      } else {
        const seen = new Set();
        for (const p of filled) {
          const k = normKey(p.name);
          if (seen.has(k)) {
            errors.push(T.errDupPlayers);
            break;
          }
          seen.add(k);
        }
      }
      if (!errors.length) {
        payload = {
          gameId: 'club_connect',
          creatorName: state.creatorName,
          note: state.note,
          club: b.club.name.trim(),
          players: b.players.map((p) => ({
            name: p.name.trim(),
            fromClub: p.fromClub.trim(),
            year: p.year.trim(),
          })),
        };
      }
    } else if (mode === 'played_with') {
      if (!b.mysteryPlayer.verified || !b.mysteryPlayer.name.trim()) {
        errors.push(T.errNeedPlayer);
      }
      const filled = b.teammates.filter((p) => p.verified && p.name.trim());
      if (filled.length < 5) {
        errors.push(T.errNeed5Players);
      } else {
        const seen = new Set();
        const ansKey = normKey(b.mysteryPlayer.name);
        for (const p of filled) {
          const k = normKey(p.name);
          if (ansKey && k === ansKey) {
            errors.push(T.errAnswerInClues);
            break;
          }
          if (seen.has(k)) {
            errors.push(T.errDupPlayers);
            break;
          }
          seen.add(k);
        }
      }
      if (!errors.length) {
        payload = {
          gameId: 'played_with',
          creatorName: state.creatorName,
          note: state.note,
          mysteryPlayer: b.mysteryPlayer.name.trim(),
          teammates: b.teammates.map((p) => ({
            name: p.name.trim(),
            sharedClub: p.club.trim(),
          })),
        };
      }
    } else if (mode === 'transfer_destination') {
      if (!b.player.verified || !b.player.name.trim()) {
        errors.push(T.errNeedFeatured);
      }
      const verifiedClubs = b.clubs.filter((c) => c.verified && c.name.trim());
      if (verifiedClubs.length < 4 || verifiedClubs.length !== b.clubs.length) {
        errors.push(T.errNeedMinClubs);
      } else {
        for (let i = 1; i < verifiedClubs.length; i++) {
          if (normKey(verifiedClubs[i].name) === normKey(verifiedClubs[i - 1].name)) {
            errors.push(T.errConsecutiveClub);
            break;
          }
        }
      }
      if (!errors.length) {
        // Engine plays reverse-chronologically (index 0 = most recent transfer)
        const transfers = [];
        for (let i = b.clubs.length - 1; i >= 1; i--) {
          transfers.push({
            fromClub: b.clubs[i - 1].name.trim(),
            toClub: b.clubs[i].name.trim(),
            year: b.clubs[i].year.trim(),
          });
        }
        payload = {
          gameId: 'transfer_destination',
          creatorName: state.creatorName,
          note: state.note,
          playerName: b.player.name.trim(),
          transfers,
        };
      }
    }

    let encoded = '';
    let shareUrl = '';
    const encodeFn = encodeCustomPuzzlePayload || ui?.encodeCustomPuzzlePayload;
    if (payload && encodeFn) {
      encoded = encodeFn(payload);
      if (encoded) {
        const origin =
          typeof location !== 'undefined' && location.origin && location.origin !== 'null'
            ? location.origin
            : 'https://playmaker.best';
        const localePrefix = isEs ? '/es' : isPt ? '/pt' : '';
        shareUrl = `${origin}${localePrefix}/games/${mode}.html#cp=${encoded}`;
      } else {
        errors.push(T.errTooLong);
      }
    }

    return {
      valid: errors.length === 0 && Boolean(encoded),
      errors,
      encoded,
      encodedLen: encoded.length,
      maxLen,
      shareUrl,
    };
  }

  function trackStudioCreated(channel, result) {
    const ui = getUI();
    if (!ui?.trackEvent) return;
    ui.trackEvent('custom_puzzle_created', {
      game_id: state.mode,
      mode: state.mode,
      payload_len: result.encodedLen || 0,
      has_creator_name: Boolean(String(state.creatorName || '').trim()),
      has_note: Boolean(state.note.trim()),
      share_channel: channel,
    });
  }

  function extractItemName(item, isClub) {
    if (!item) return '';
    if (typeof item === 'string') return item.trim();
    return String(
      isClub
        ? item.name || item.Name || item.club_name || ''
        : item.Name || item.name || item.player_name || ''
    ).trim();
  }

  function attachCatalogCombobox(inputId, listId, catalogType, onVerifiedSelect, onRawInput) {
    const ui = getUI();
    const input = document.getElementById(inputId);
    const list = document.getElementById(listId);
    if (!input || !list || !ui?.FootyDropdown) return;

    const isClub = catalogType === 'clubs';
    ui.FootyDropdown({
      inputId,
      listId,
      catalogType,
      entityType: isClub ? 'club' : 'player',
      maxResults: 20,
      minQueryLength: isClub ? 1 : 2,
      labelFn: (item) => extractItemName(item, isClub),
      onSelect: (item) => {
        const picked = extractItemName(item, isClub);
        if (!picked) return;
        input.value = picked;
        onVerifiedSelect(picked);
        supersedeUndoSnapshot();
        refreshPreviewAndValidation();
      },
    });

    input.addEventListener('input', () => {
      onRawInput(input.value);
      supersedeUndoSnapshot();
      refreshPreviewAndValidation();
    });
  }

  function renderSlotStatusBadge(verified) {
    return verified
      ? `<span class="cps-verified-badge">${esc(T.verified)}</span>`
      : `<span class="cps-unverified-badge">${esc(T.selectFromList)}</span>`;
  }

  function renderModeTabs() {
    const modes = ['club_connect', 'played_with', 'transfer_destination'];
    return `
      <div class="cps-mode-tabs" role="tablist" aria-label="${isEs ? 'Modos de juego' : isPt ? 'Modos de jogo' : 'Game modes'}">
        ${modes
          .map((m) => {
            const info = T.modes[m];
            const selected = state.mode === m;
            return `
              <button
                type="button"
                role="tab"
                id="cps-tab-${m}"
                data-cps-mode="${m}"
                aria-controls="cps-studio-tabpanel"
                aria-selected="${selected ? 'true' : 'false'}"
                tabindex="${selected ? '0' : '-1'}"
                class="cps-mode-tab"
              >
                <span class="cps-mode-icon" aria-hidden="true">${info.icon}</span>
                <span class="cps-mode-meta">
                  <span class="cps-mode-title">${esc(info.title)}</span>
                  <span class="cps-mode-desc">${esc(info.desc)}</span>
                </span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderBoardFormHtml() {
    const mode = state.mode;
    const b = state.boards[mode];
    let fieldsHtml;

    if (mode === 'club_connect') {
      fieldsHtml = `
        <div class="cps-slot is-answer ${b.club.verified ? 'is-verified' : ''}" data-slot-id="cc-club">
          <div class="cps-slot-top">
            <label for="cps-cc-club" class="cps-slot-label">
              <span class="cps-slot-num">★</span>
              <span>${esc(T.mysteryClubLabel)}</span>
            </label>
            <span data-badge-for="cc-club">${renderSlotStatusBadge(b.club.verified)}</span>
          </div>
          <div class="cps-combo-wrap">
            <input
              id="cps-cc-club"
              type="text"
              autocomplete="off"
              class="cps-input"
              value="${esc(b.club.name)}"
              placeholder="${esc(T.mysteryClubPlaceholder)}"
            />
            <div id="cps-cc-club-list" class="cps-dropdown-list hidden"></div>
          </div>
        </div>

        <div class="cps-section-label">
          <span>${esc(T.connectedPlayersSection)}</span>
        </div>
        <div class="cps-field-group">
          ${b.players
            .map(
              (p, idx) => `
              <div class="cps-slot ${p.verified ? 'is-verified' : ''}" data-slot-id="cc-p-${idx}">
                <div class="cps-slot-top">
                  <label for="cps-cc-p-${idx}" class="cps-slot-label">
                    <span class="cps-slot-num">${idx + 1}</span>
                    <span>${esc(T.clueLabel)} ${idx + 1}</span>
                  </label>
                  <span data-badge-for="cc-p-${idx}">${renderSlotStatusBadge(p.verified)}</span>
                </div>
                <div class="cps-combo-wrap">
                  <input
                    id="cps-cc-p-${idx}"
                    type="text"
                    autocomplete="off"
                    class="cps-input"
                    value="${esc(p.name)}"
                    placeholder="${esc(T.playerPlaceholder)}"
                  />
                  <div id="cps-cc-p-${idx}-list" class="cps-dropdown-list hidden"></div>
                </div>
                <div class="cps-meta-row">
                  <input
                    type="text"
                    class="cps-input cps-input-sm"
                    data-meta-kind="cc-from"
                    data-idx="${idx}"
                    maxlength="40"
                    value="${esc(p.fromClub)}"
                    placeholder="${esc(T.optionalFromClub)}"
                    aria-label="${esc(T.optionalFromClub)} ${idx + 1}"
                  />
                  <input
                    type="text"
                    class="cps-input cps-input-sm"
                    data-meta-kind="cc-year"
                    data-idx="${idx}"
                    maxlength="9"
                    value="${esc(p.year)}"
                    placeholder="${esc(T.optionalYear)}"
                    aria-label="${esc(T.optionalYear)} ${idx + 1}"
                  />
                </div>
              </div>
            `
            )
            .join('')}
        </div>
      `;
    } else if (mode === 'played_with') {
      fieldsHtml = `
        <div class="cps-slot is-answer ${b.mysteryPlayer.verified ? 'is-verified' : ''}" data-slot-id="pw-answer">
          <div class="cps-slot-top">
            <label for="cps-pw-answer" class="cps-slot-label">
              <span class="cps-slot-num">★</span>
              <span>${esc(T.mysteryPlayerLabel)}</span>
            </label>
            <span data-badge-for="pw-answer">${renderSlotStatusBadge(b.mysteryPlayer.verified)}</span>
          </div>
          <div class="cps-combo-wrap">
            <input
              id="cps-pw-answer"
              type="text"
              autocomplete="off"
              class="cps-input"
              value="${esc(b.mysteryPlayer.name)}"
              placeholder="${esc(T.mysteryPlayerPlaceholder)}"
            />
            <div id="cps-pw-answer-list" class="cps-dropdown-list hidden"></div>
          </div>
        </div>

        <div class="cps-section-label">
          <span>${esc(T.teammatesSection)}</span>
        </div>
        <div class="cps-field-group">
          ${b.teammates
            .map(
              (p, idx) => `
              <div class="cps-slot ${p.verified ? 'is-verified' : ''}" data-slot-id="pw-t-${idx}">
                <div class="cps-slot-top">
                  <label for="cps-pw-t-${idx}" class="cps-slot-label">
                    <span class="cps-slot-num">${idx + 1}</span>
                    <span>${esc(T.teammateLabel)} ${idx + 1}</span>
                  </label>
                  <span data-badge-for="pw-t-${idx}">${renderSlotStatusBadge(p.verified)}</span>
                </div>
                <div class="cps-combo-wrap">
                  <input
                    id="cps-pw-t-${idx}"
                    type="text"
                    autocomplete="off"
                    class="cps-input"
                    value="${esc(p.name)}"
                    placeholder="${esc(T.playerPlaceholder)}"
                  />
                  <div id="cps-pw-t-${idx}-list" class="cps-dropdown-list hidden"></div>
                </div>
                <div class="cps-meta-row is-single">
                  <input
                    type="text"
                    class="cps-input cps-input-sm"
                    data-meta-kind="pw-club"
                    data-idx="${idx}"
                    maxlength="40"
                    value="${esc(p.club)}"
                    placeholder="${esc(T.optionalSharedClub)}"
                    aria-label="${esc(T.optionalSharedClub)} ${idx + 1}"
                  />
                </div>
              </div>
            `
            )
            .join('')}
        </div>
      `;
    } else {
      fieldsHtml = `
        <div class="cps-slot is-answer ${b.player.verified ? 'is-verified' : ''}" data-slot-id="td-player">
          <div class="cps-slot-top">
            <label for="cps-td-player" class="cps-slot-label">
              <span class="cps-slot-num">★</span>
              <span>${esc(T.featuredPlayerLabel)}</span>
            </label>
            <span data-badge-for="td-player">${renderSlotStatusBadge(b.player.verified)}</span>
          </div>
          <div class="cps-combo-wrap">
            <input
              id="cps-td-player"
              type="text"
              autocomplete="off"
              class="cps-input"
              value="${esc(b.player.name)}"
              placeholder="${esc(T.featuredPlayerPlaceholder)}"
            />
            <div id="cps-td-player-list" class="cps-dropdown-list hidden"></div>
          </div>
        </div>

        <div class="cps-section-label">
          <span>${esc(T.careerPathSection)}</span>
          <span>${b.clubs.length - 1} ${isEs ? 'fichajes' : isPt ? 'transferências' : 'transfers'}</span>
        </div>
        <div class="cps-field-group">
          ${b.clubs
            .map(
              (c, idx) => `
              <div class="cps-slot ${c.verified ? 'is-verified' : ''}" data-slot-id="td-c-${idx}">
                <div class="cps-slot-top">
                  <label for="cps-td-c-${idx}" class="cps-slot-label">
                    <span class="cps-slot-num">${idx + 1}</span>
                    <span>${esc(T.clubStepLabel)} ${idx + 1}${idx === 0 ? (isEs ? ' (Inicio)' : isPt ? ' (Início)' : ' (Start)') : idx === b.clubs.length - 1 ? (isEs ? ' (Destino final)' : isPt ? ' (Destino final)' : ' (Latest)') : ''}</span>
                  </label>
                  <div style="display:flex;align-items:center;gap:0.4rem;">
                    <span data-badge-for="td-c-${idx}">${renderSlotStatusBadge(c.verified)}</span>
                    ${
                      b.clubs.length > 4
                        ? `<button type="button" class="cps-remove-btn" data-remove-club="${idx}">${esc(T.remove)}</button>`
                        : ''
                    }
                  </div>
                </div>
                <div class="cps-combo-wrap">
                  <input
                    id="cps-td-c-${idx}"
                    type="text"
                    autocomplete="off"
                    class="cps-input"
                    value="${esc(c.name)}"
                    placeholder="${esc(T.clubPlaceholder)}"
                  />
                  <div id="cps-td-c-${idx}-list" class="cps-dropdown-list hidden"></div>
                </div>
                ${
                  idx > 0
                    ? `<div class="cps-meta-row is-single">
                        <input
                          type="text"
                          class="cps-input cps-input-sm"
                          data-meta-kind="td-year"
                          data-idx="${idx}"
                          maxlength="9"
                          value="${esc(c.year)}"
                          placeholder="${esc(T.optionalYear)}"
                          aria-label="${esc(T.optionalYear)} ${idx + 1}"
                        />
                      </div>`
                    : ''
                }
              </div>
            `
            )
            .join('')}
        </div>
        ${
          b.clubs.length < 7
            ? `<div class="cps-step-actions">
                <button type="button" id="cps-add-club-btn" class="cps-chip-btn">${esc(T.addClubStep)}</button>
              </div>`
            : ''
        }
      `;
    }

    return `
      ${fieldsHtml}
      <div class="cps-section-label">
        <span>${esc(T.creatorSection)}</span>
      </div>
      <div class="cps-creator-grid">
        <div>
          <label for="cps-creator-name" class="cps-field-label">${esc(T.creatorNameLabel)}</label>
          <input
            id="cps-creator-name"
            type="text"
            maxlength="16"
            autocomplete="nickname"
            class="cps-input cps-input-sm"
            value="${esc(state.creatorName)}"
            placeholder="${esc(T.creatorNamePlaceholder)}"
          />
        </div>
        <div>
          <label for="cps-note" class="cps-field-label">${esc(T.noteLabel)}</label>
          <input
            id="cps-note"
            type="text"
            maxlength="60"
            class="cps-input cps-input-sm"
            value="${esc(state.note)}"
            placeholder="${esc(T.notePlaceholder)}"
          />
        </div>
      </div>
      <div id="cps-validation-box" class="cps-validation" role="status" aria-live="polite"></div>
    `;
  }

  function renderPreviewBoardInner() {
    const mode = state.mode;
    const b = state.boards[mode];
    const reveal = state.previewReveal;
    const creatorLabel = String(state.creatorName || '').trim() || T.anonymous;
    const noteHtml = state.note.trim()
      ? `<div class="cps-preview-note">“${esc(state.note.trim())}”</div>`
      : '';

    let bodyHtml;
    if (mode === 'club_connect') {
      const answerVal = reveal ? b.club.name.trim() || T.emptySlot : T.hiddenAnswer;
      bodyHtml = `
        <div class="cps-preview-answer-box">
          <div class="cps-preview-answer-kicker">${esc(T.mysteryClubKicker)}</div>
          <div class="cps-preview-answer-val">${esc(answerVal)}</div>
        </div>
        <div class="cps-preview-list">
          ${b.players
            .map((p, idx) => {
              const sub = [p.fromClub.trim(), p.year.trim()].filter(Boolean).join(' · ');
              return `
                <div class="cps-preview-row">
                  <span class="cps-preview-row-num">#${idx + 1}</span>
                  <span class="cps-preview-row-main ${p.name.trim() ? '' : 'cps-preview-empty'}">
                    ${esc(p.name.trim() || T.emptySlot)}
                  </span>
                  ${sub ? `<span class="cps-preview-row-sub">${esc(sub)}</span>` : ''}
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    } else if (mode === 'played_with') {
      const answerVal = reveal ? b.mysteryPlayer.name.trim() || T.emptySlot : T.hiddenAnswer;
      bodyHtml = `
        <div class="cps-preview-answer-box">
          <div class="cps-preview-answer-kicker">${esc(T.mysteryPlayerKicker)}</div>
          <div class="cps-preview-answer-val">${esc(answerVal)}</div>
        </div>
        <div class="cps-preview-list">
          ${b.teammates
            .map((p, idx) => {
              return `
                <div class="cps-preview-row">
                  <span class="cps-preview-row-num">#${idx + 1}</span>
                  <span class="cps-preview-row-main ${p.name.trim() ? '' : 'cps-preview-empty'}">
                    ${esc(p.name.trim() || T.emptySlot)}
                  </span>
                  ${p.club.trim() ? `<span class="cps-preview-row-sub">${esc(p.club.trim())}</span>` : ''}
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    } else {
      const playerVal = b.player.name.trim() || T.emptySlot;
      const steps = [];
      for (let i = b.clubs.length - 1; i >= 1; i--) {
        const fromClub = b.clubs[i - 1].name.trim();
        const toClub = b.clubs[i].name.trim();
        const yr = b.clubs[i].year.trim();
        steps.push({ fromClub, toClub, yr });
      }
      bodyHtml = `
        <div class="cps-preview-answer-box">
          <div class="cps-preview-answer-kicker">${esc(T.careerKicker)}</div>
          <div class="cps-preview-answer-val">${esc(playerVal)}</div>
        </div>
        <div class="cps-preview-list">
          ${steps
            .map((s, idx) => {
              const left = reveal ? s.fromClub || T.emptySlot : T.fromUnknown;
              const right = s.toClub || T.emptySlot;
              return `
                <div class="cps-preview-row">
                  <span class="cps-preview-row-num">${idx + 1}</span>
                  <span class="cps-preview-row-main">
                    <span class="${reveal && s.fromClub ? '' : 'cps-preview-empty'}">${esc(left)}</span>
                    &nbsp;→&nbsp;
                    <span class="${s.toClub ? '' : 'cps-preview-empty'}">${esc(right)}</span>
                  </span>
                  ${s.yr ? `<span class="cps-preview-row-sub">${esc(s.yr)}</span>` : ''}
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    }

    return `
      <div class="cps-preview-banner">
        <span class="cps-preview-pill">🧩 ${esc(T.customPuzzlePill)}</span>
        <span class="cps-preview-creator">${esc(T.byCreator)} ${esc(creatorLabel)}</span>
        ${noteHtml}
      </div>
      ${bodyHtml}
    `;
  }

  function updateSlotVisual(slotId, verified) {
    const slotEl = root.querySelector(`[data-slot-id="${slotId}"]`);
    if (slotEl) slotEl.classList.toggle('is-verified', Boolean(verified));
    const badgeEl = root.querySelector(`[data-badge-for="${slotId}"]`);
    if (badgeEl) badgeEl.innerHTML = renderSlotStatusBadge(Boolean(verified));
  }

  function refreshPreviewAndValidation() {
    const res = buildPayloadAndValidate();
    const previewBoard = document.getElementById('cps-preview-board');
    if (previewBoard) previewBoard.innerHTML = renderPreviewBoardInner();

    const valBox = document.getElementById('cps-validation-box');
    if (valBox) {
      if (res.valid) {
        valBox.className = 'cps-validation is-ok';
        valBox.textContent = `✓ ${T.readyMsg}`;
      } else {
        valBox.className = 'cps-validation is-error';
        valBox.textContent = res.errors[0] || '';
      }
    }

    const meterText = document.getElementById('cps-meter-text');
    const meterFill = document.getElementById('cps-meter-fill');
    if (meterText) {
      meterText.textContent = `${res.encodedLen} / ${res.maxLen} ${isEs || isPt ? 'caracteres' : 'chars'}`;
    }
    if (meterFill) {
      const pct = Math.min(100, Math.round((res.encodedLen / res.maxLen) * 100));
      meterFill.style.width = `${pct}%`;
      meterFill.className = `cps-meter-fill${
        res.encodedLen > res.maxLen ? ' is-over' : pct > 80 ? ' is-warn' : ''
      }`;
    }

    const copyBtn = document.getElementById('cps-copy-btn');
    const waBtn = document.getElementById('cps-wa-btn');
    const shareBtn = document.getElementById('cps-native-share-btn');
    const testBtn = document.getElementById('cps-test-play-btn');
    const urlBox = document.getElementById('cps-url-preview');

    if (copyBtn) copyBtn.disabled = !res.valid;
    if (waBtn) waBtn.disabled = !res.valid;
    if (shareBtn) shareBtn.disabled = !res.valid;
    if (testBtn) {
      testBtn.setAttribute('aria-disabled', res.valid ? 'false' : 'true');
      if (res.valid) {
        testBtn.setAttribute('href', res.shareUrl);
        testBtn.removeAttribute('tabindex');
      } else {
        testBtn.removeAttribute('href');
        testBtn.setAttribute('tabindex', '-1');
      }
    }
    if (urlBox) {
      urlBox.textContent = res.valid
        ? res.shareUrl
        : isEs
          ? 'Completa los campos verificados para generar tu enlace #cp=...'
          : isPt
            ? 'Preencha os campos verificados para gerar seu link #cp=...'
            : 'Complete all verified fields to generate your #cp= link...';
    }
  }

  function bindCurrentModeInputs() {
    const mode = state.mode;
    const b = state.boards[mode];

    if (mode === 'club_connect') {
      attachCatalogCombobox(
        'cps-cc-club',
        'cps-cc-club-list',
        'clubs',
        (picked) => {
          b.club = { name: picked, verified: true };
          updateSlotVisual('cc-club', true);
        },
        (raw) => {
          b.club = { name: raw, verified: false };
          updateSlotVisual('cc-club', false);
        }
      );
      b.players.forEach((p, idx) => {
        attachCatalogCombobox(
          `cps-cc-p-${idx}`,
          `cps-cc-p-${idx}-list`,
          'players',
          (picked) => {
            p.name = picked;
            p.verified = true;
            updateSlotVisual(`cc-p-${idx}`, true);
          },
          (raw) => {
            p.name = raw;
            p.verified = false;
            updateSlotVisual(`cc-p-${idx}`, false);
          }
        );
      });
    } else if (mode === 'played_with') {
      attachCatalogCombobox(
        'cps-pw-answer',
        'cps-pw-answer-list',
        'players',
        (picked) => {
          b.mysteryPlayer = { name: picked, verified: true };
          updateSlotVisual('pw-answer', true);
        },
        (raw) => {
          b.mysteryPlayer = { name: raw, verified: false };
          updateSlotVisual('pw-answer', false);
        }
      );
      b.teammates.forEach((p, idx) => {
        attachCatalogCombobox(
          `cps-pw-t-${idx}`,
          `cps-pw-t-${idx}-list`,
          'players',
          (picked) => {
            p.name = picked;
            p.verified = true;
            updateSlotVisual(`pw-t-${idx}`, true);
          },
          (raw) => {
            p.name = raw;
            p.verified = false;
            updateSlotVisual(`pw-t-${idx}`, false);
          }
        );
      });
    } else {
      attachCatalogCombobox(
        'cps-td-player',
        'cps-td-player-list',
        'players',
        (picked) => {
          b.player = { name: picked, verified: true };
          updateSlotVisual('td-player', true);
        },
        (raw) => {
          b.player = { name: raw, verified: false };
          updateSlotVisual('td-player', false);
        }
      );
      b.clubs.forEach((c, idx) => {
        attachCatalogCombobox(
          `cps-td-c-${idx}`,
          `cps-td-c-${idx}-list`,
          'clubs',
          (picked) => {
            c.name = picked;
            c.verified = true;
            updateSlotVisual(`td-c-${idx}`, true);
          },
          (raw) => {
            c.name = raw;
            c.verified = false;
            updateSlotVisual(`td-c-${idx}`, false);
          }
        );
      });
      const addClubBtn = document.getElementById('cps-add-club-btn');
      if (addClubBtn) {
        addClubBtn.addEventListener('click', () => {
          if (b.clubs.length < 7) {
            b.clubs.push({ name: '', verified: false, year: '' });
            supersedeUndoSnapshot();
            renderStudio(`#cps-td-c-${b.clubs.length - 1}`);
          }
        });
      }
      root.querySelectorAll('[data-remove-club]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-remove-club'));
          if (b.clubs.length > 4 && Number.isInteger(idx) && idx >= 0 && idx < b.clubs.length) {
            b.clubs.splice(idx, 1);
            supersedeUndoSnapshot();
            renderStudio(`#cps-td-c-${Math.min(idx, b.clubs.length - 1)}`);
          }
        });
      });
    }

    // Optional metadata inputs
    root.querySelectorAll('[data-meta-kind]').forEach((input) => {
      input.addEventListener('input', () => {
        const kind = input.getAttribute('data-meta-kind');
        const idx = Number(input.getAttribute('data-idx'));
        if (kind === 'cc-from' && state.boards.club_connect.players[idx]) {
          state.boards.club_connect.players[idx].fromClub = input.value;
        } else if (kind === 'cc-year' && state.boards.club_connect.players[idx]) {
          state.boards.club_connect.players[idx].year = input.value;
        } else if (kind === 'pw-club' && state.boards.played_with.teammates[idx]) {
          state.boards.played_with.teammates[idx].club = input.value;
        } else if (kind === 'td-year' && state.boards.transfer_destination.clubs[idx]) {
          state.boards.transfer_destination.clubs[idx].year = input.value;
        }
        supersedeUndoSnapshot();
        refreshPreviewAndValidation();
      });
    });

    // Creator name & note
    const nameInput = document.getElementById('cps-creator-name');
    if (nameInput) {
      nameInput.addEventListener('input', () => {
        state.creatorName = nameInput.value;
        saveCreatorName(nameInput.value);
        refreshPreviewAndValidation();
      });
    }
    const noteInput = document.getElementById('cps-note');
    if (noteInput) {
      noteInput.addEventListener('input', () => {
        state.note = noteInput.value;
        supersedeUndoSnapshot();
        refreshPreviewAndValidation();
      });
    }
  }

  let pendingUndoSnapshot = null;

  function supersedeUndoSnapshot() {
    if (pendingUndoSnapshot) {
      dismissUndoToast();
    }
  }

  function cloneBoardState(board) {
    return JSON.parse(JSON.stringify(board));
  }

  function hasActiveDraft(mode) {
    if (String(state.note || '').trim()) return true;
    const b = state.boards[mode];
    if (!b) return false;
    if (mode === 'club_connect') {
      if (String(b.club?.name || '').trim()) return true;
      return (b.players || []).some(
        (p) =>
          String(p.name || '').trim() ||
          String(p.fromClub || '').trim() ||
          String(p.year || '').trim()
      );
    }
    if (mode === 'played_with') {
      if (String(b.mysteryPlayer?.name || '').trim()) return true;
      return (b.teammates || []).some(
        (p) => String(p.name || '').trim() || String(p.club || '').trim()
      );
    }
    if (String(b.player?.name || '').trim()) return true;
    if ((b.clubs || []).length !== 4) return true;
    return (b.clubs || []).some((c) => String(c.name || '').trim() || String(c.year || '').trim());
  }

  function dismissUndoToast(opts) {
    const prevSnapshot = pendingUndoSnapshot;
    pendingUndoSnapshot = null;
    const toast = document.getElementById('cps-undo-toast');
    const focusWasInside = Boolean(
      toast && document.activeElement && toast.contains(document.activeElement)
    );
    if (toast) toast.remove();
    if (focusWasInside && opts?.restoreFocus !== false) {
      const primaryTarget = prevSnapshot?.sourceFocusTarget || null;
      const fallbackSelectors = ['#cps-reset-btn', '#cps-example-btn', '#cps-studio-tabpanel'];
      const ui = getUI();
      const moved =
        typeof ui?.moveFocusSafely === 'function'
          ? ui.moveFocusSafely(primaryTarget, fallbackSelectors)
          : null;
      if (!moved) {
        const candidates = primaryTarget
          ? [primaryTarget, ...fallbackSelectors]
          : fallbackSelectors;
        for (const sel of candidates) {
          const nextFocusEl = root.querySelector(sel);
          if (nextFocusEl && typeof nextFocusEl.focus === 'function') {
            if (sel === '#cps-studio-tabpanel' && !nextFocusEl.hasAttribute('tabindex')) {
              nextFocusEl.setAttribute('tabindex', '-1');
            }
            nextFocusEl.focus();
            break;
          }
        }
      }
    }
  }

  function getOrCreateUndoToastHost() {
    let host = document.getElementById('cps-undo-toast-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'cps-undo-toast-host';
      host.className = 'cps-undo-toast-host';
      document.body.appendChild(host);
    }
    return host;
  }

  function showUndoToast(message, snapshot) {
    dismissUndoToast({ restoreFocus: false });
    pendingUndoSnapshot = snapshot;
    const ui = getUI();
    const hasAnnouncer = typeof ui?.FootyAnnouncer?.announce === 'function';
    const host = getOrCreateUndoToastHost();
    const toast = document.createElement('div');
    toast.id = 'cps-undo-toast';
    toast.className = 'cps-undo-toast';
    const msgLiveAttrs = hasAnnouncer ? '' : ' role="status" aria-live="polite"';
    toast.innerHTML = `
      <span class="cps-undo-toast-msg"${msgLiveAttrs}>${esc(message)}</span>
      <div class="cps-undo-toast-actions">
        <button type="button" id="cps-undo-btn" class="cps-undo-btn">${esc(T.undo)}</button>
        <button type="button" id="cps-undo-dismiss-btn" class="cps-undo-dismiss-btn" aria-label="${esc(T.dismiss)}">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
      </div>
    `;
    host.appendChild(toast);

    if (hasAnnouncer) {
      ui.FootyAnnouncer.announce(message, 'polite');
    }

    toast.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissUndoToast({ restoreFocus: true });
      }
    });

    toast.querySelector('#cps-undo-btn')?.addEventListener('click', () => {
      const snap = pendingUndoSnapshot;
      dismissUndoToast({ restoreFocus: false });
      if (!snap) return;
      state.mode = snap.mode;
      state.boards[snap.mode] = cloneBoardState(snap.board);
      state.note = snap.note;
      renderStudio(snap.sourceFocusTarget);
    });

    toast.querySelector('#cps-undo-dismiss-btn')?.addEventListener('click', () => {
      dismissUndoToast({ restoreFocus: true });
    });
  }

  function loadExampleForCurrentMode(focusTarget) {
    const mode = state.mode;
    const ex = EXAMPLES[mode];
    if (!ex) return;
    const resolvedFocusTarget = typeof focusTarget === 'string' ? focusTarget : undefined;
    const snapshot = hasActiveDraft(mode)
      ? {
          mode,
          board: cloneBoardState(state.boards[mode]),
          note: state.note,
          sourceFocusTarget: resolvedFocusTarget || '#cps-example-btn',
        }
      : null;
    if (mode === 'club_connect') {
      state.boards.club_connect = {
        club: { name: ex.club, verified: true },
        players: ex.players.map((p) => ({
          name: p.name,
          verified: true,
          fromClub: p.fromClub || '',
          year: p.year || '',
        })),
      };
    } else if (mode === 'played_with') {
      state.boards.played_with = {
        mysteryPlayer: { name: ex.mysteryPlayer, verified: true },
        teammates: ex.teammates.map((p) => ({
          name: p.name,
          verified: true,
          club: p.club || '',
        })),
      };
    } else {
      state.boards.transfer_destination = {
        player: { name: ex.player, verified: true },
        clubs: ex.clubs.map((c) => ({
          name: c.name,
          verified: true,
          year: c.year || '',
        })),
      };
    }
    state.note = ex.note || '';
    renderStudio(resolvedFocusTarget);
    if (snapshot) {
      showUndoToast(T.exampleLoaded, snapshot);
    }
  }

  function renderStudio(focusTarget) {
    const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    root.innerHTML = `
      ${renderModeTabs()}
      <div id="cps-studio-tabpanel" class="cps-grid" role="tabpanel" aria-labelledby="cps-tab-${state.mode}">
        <section class="cps-card" aria-label="${esc(T.buildTitle)}">
          <div class="cps-card-head">
            <div>
              <h2 class="cps-card-title">${esc(T.buildTitle)}</h2>
              <p class="cps-card-subtitle">${esc(T.buildSubtitle)}</p>
            </div>
            <div class="cps-head-actions">
              <button type="button" id="cps-example-btn" class="cps-chip-btn">✨ ${esc(T.loadExample)}</button>
              <button type="button" id="cps-reset-btn" class="cps-chip-btn cps-chip-btn-danger">${esc(T.reset)}</button>
            </div>
          </div>
          ${renderBoardFormHtml()}
        </section>

        <aside class="cps-card cps-preview-card" aria-label="${esc(T.previewTitle)}">
          <div class="cps-card-head">
            <h2 class="cps-card-title">${esc(T.previewTitle)}</h2>
            <div class="cps-preview-toggle" role="group" aria-label="${esc(T.previewTitle)}">
              <button type="button" id="cps-pv-friend" aria-pressed="${!state.previewReveal ? 'true' : 'false'}">${esc(T.friendView)}</button>
              <button type="button" id="cps-pv-answer" aria-pressed="${state.previewReveal ? 'true' : 'false'}">${esc(T.answerPeek)}</button>
            </div>
          </div>

          <div id="cps-preview-board" class="cps-preview-board"></div>

          <div class="cps-meter">
            <div class="cps-meter-top">
              <span>${esc(T.urlLengthLabel)}</span>
              <span id="cps-meter-text">0 / 1200</span>
            </div>
            <div class="cps-meter-track">
              <div id="cps-meter-fill" class="cps-meter-fill" style="width:0%"></div>
            </div>
          </div>

          <div class="cps-actions">
            <button type="button" id="cps-copy-btn" class="cps-btn-primary" disabled>
              🔗 <span>${esc(T.copyLink)}</span>
            </button>
            <div class="cps-actions-row">
              <button type="button" id="cps-wa-btn" class="cps-btn-secondary cps-btn-wa" disabled>
                💬 <span>${esc(T.whatsappShare)}</span>
              </button>
              ${
                canWebShare
                  ? `<button type="button" id="cps-native-share-btn" class="cps-btn-secondary" disabled>📤 <span>${esc(T.nativeShare)}</span></button>`
                  : `<a id="cps-test-play-btn" target="_blank" rel="noopener" aria-disabled="true" tabindex="-1" class="cps-btn-secondary">▶ <span>${esc(T.testPlay)}</span></a>`
              }
            </div>
            ${
              canWebShare
                ? `<a id="cps-test-play-btn" target="_blank" rel="noopener" aria-disabled="true" tabindex="-1" class="cps-btn-secondary" style="width:100%">▶ <span>${esc(T.testPlay)}</span></a>`
                : ''
            }
          </div>

          <div id="cps-url-preview" class="cps-url-preview" aria-live="polite"></div>
        </aside>
      </div>
    `;

    // Bind mode tabs & arrow keys
    const tabBtns = Array.from(root.querySelectorAll('[data-cps-mode]'));
    tabBtns.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.getAttribute('data-cps-mode');
        if (nextMode && nextMode !== state.mode) {
          state.mode = nextMode;
          renderStudio(`#cps-tab-${state.mode}`);
        }
      });
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const dir = e.key === 'ArrowRight' ? 1 : -1;
          const next = tabBtns[(idx + dir + tabBtns.length) % tabBtns.length];
          next?.focus();
          next?.click();
        }
      });
    });

    // Example & Reset
    document.getElementById('cps-example-btn')?.addEventListener('click', () => {
      loadExampleForCurrentMode('#cps-example-btn');
    });
    document.getElementById('cps-reset-btn')?.addEventListener('click', () => {
      const mode = state.mode;
      const snapshot = hasActiveDraft(mode)
        ? {
            mode,
            board: cloneBoardState(state.boards[mode]),
            note: state.note,
            sourceFocusTarget: '#cps-reset-btn',
          }
        : null;
      state.boards[mode] = emptyStateForMode(mode);
      state.note = '';
      renderStudio('#cps-reset-btn');
      if (snapshot) {
        showUndoToast(T.boardCleared, snapshot);
      }
    });

    // Preview toggle
    document.getElementById('cps-pv-friend')?.addEventListener('click', () => {
      state.previewReveal = false;
      document.getElementById('cps-pv-friend')?.setAttribute('aria-pressed', 'true');
      document.getElementById('cps-pv-answer')?.setAttribute('aria-pressed', 'false');
      refreshPreviewAndValidation();
    });
    document.getElementById('cps-pv-answer')?.addEventListener('click', () => {
      state.previewReveal = true;
      document.getElementById('cps-pv-friend')?.setAttribute('aria-pressed', 'false');
      document.getElementById('cps-pv-answer')?.setAttribute('aria-pressed', 'true');
      refreshPreviewAndValidation();
    });

    // Copy Link
    document.getElementById('cps-copy-btn')?.addEventListener('click', async () => {
      const res = buildPayloadAndValidate();
      if (!res.valid) return;
      const btn = document.getElementById('cps-copy-btn');
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(res.shareUrl);
          copied = true;
        }
      } catch {
        // fallback below
      }
      if (!copied) {
        try {
          const ta = document.createElement('textarea');
          ta.value = res.shareUrl;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand('copy');
          document.body.removeChild(ta);
        } catch {
          // clipboard unavailable
        }
      }
      if (copied) {
        getUI()?.toast?.(T.copiedLink, 'success');
        if (btn) {
          const prev = btn.innerHTML;
          btn.innerHTML = `✓ <span>${esc(T.copiedLink)}</span>`;
          setTimeout(() => {
            if (document.body.contains(btn)) btn.innerHTML = prev;
          }, 2200);
        }
        trackStudioCreated('copy', res);
      }
    });

    // WhatsApp Share
    document.getElementById('cps-wa-btn')?.addEventListener('click', () => {
      const res = buildPayloadAndValidate();
      if (!res.valid) return;
      const modeName = T.modes[state.mode]?.title || state.mode;
      const text = `${T.waInvitePrefix}\n⚽ ${modeName}\n🔗 ${res.shareUrl}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
      trackStudioCreated('whatsapp', res);
    });

    // Native Web Share
    document.getElementById('cps-native-share-btn')?.addEventListener('click', async () => {
      const res = buildPayloadAndValidate();
      if (!res.valid) return;
      const modeName = T.modes[state.mode]?.title || state.mode;
      try {
        await navigator.share({
          title: `Playmaker — ${modeName}`,
          text: T.waInvitePrefix,
          url: res.shareUrl,
        });
        trackStudioCreated('web_share', res);
      } catch {
        // user cancelled share sheet
      }
    });

    // Test Play analytics & disabled activation guard
    document.getElementById('cps-test-play-btn')?.addEventListener('click', (e) => {
      const res = buildPayloadAndValidate();
      if (!res.valid) {
        e.preventDefault();
        return;
      }
      trackStudioCreated('test_play', res);
    });

    bindCurrentModeInputs();
    refreshPreviewAndValidation();

    if (typeof focusTarget === 'string' && focusTarget) {
      const nextFocusEl = root.querySelector(focusTarget);
      if (nextFocusEl && typeof nextFocusEl.focus === 'function') {
        nextFocusEl.focus();
      }
    }
  }

  function boot() {
    hydrateCreatorName();
    renderStudio();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
