(function () {
  'use strict';

  const state = {
    user: null,
    providers: { google: false, github: false, gemini: false, demo: true },
    puzzles: [],
    currentPuzzle: null,
    gridSize: 4,
    ws: null,
    localPlayerId: null,
    localName: 'Guest Player',
    room: null, // active multiplayer room object
    remoteCursors: new Map(), // playerId -> DOM el
    startedAt: Date.now(),
    elapsedMs: 0,
    timerInterval: null,
    completed: false
  };

  const $ = (id) => document.getElementById(id);

  // ---------- Helpers ----------
  function formatTime(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function initials(name = '') {
    return name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || '?';
  }

  function escapeHtml(str = '') {
    return String(str).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[ch]);
  }

  function toast(message, variant = '') {
    const el = document.createElement('div');
    el.className = `toast${variant ? ` is-${variant}` : ''}`;
    el.textContent = message;
    $('toast-container').appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3000);
  }

  async function fetchJson(url, options) {
    const res = await fetch(url, options);
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = null;
    }
    if (!res.ok) {
      throw new Error(data?.error || `Request failed (${res.status})`);
    }
    if (data === null) {
      throw new Error('Unexpected response from server.');
    }
    return data;
  }

  function openModal(id) {
    $(id)?.classList.remove('is-hidden');
  }

  function closeModal(id) {
    $(id)?.classList.add('is-hidden');
  }

  function renderAvatarEl(el, { name, color, avatar }) {
    el.style.background = color || '#b87a1e';
    if (avatar) {
      el.innerHTML = `<img src="${escapeHtml(avatar)}" alt="${escapeHtml(name)}" />`;
    } else {
      el.textContent = initials(name);
    }
  }

  // ---------- Initialize Puzzle Engine ----------
  const engine = new window.JigsawEngine({
    canvas: $('puzzle-canvas'),
    trayEl: $('tray-scroll'),
    stageEl: $('board-stage'),
    callbacks: {
      getLocalPlayerId: () => state.localPlayerId,
      onProgress: ({ placed, total, inTray, moves, connections }) => {
        $('hud-progress-text').textContent = `${placed}/${total}`;
        $('hud-progress-fill').style.width = `${total > 0 ? Math.round((placed / total) * 100) : 0}%`;
        $('hud-moves').textContent = String(moves);
        $('tray-count').textContent = `${inTray} left`;

        const hint = $('stage-hint');
        const hintText = $('stage-hint-text');
        if (connections > 0 && placed < total) {
          hint.classList.add('is-active');
          hintText.textContent = `${connections} linked · Hold to drag connected pieces`;
        } else {
          hint.classList.remove('is-active');
          hintText.textContent = 'Long-press to move connected pieces together';
        }
      },
      onGroupSelected: (count) => {
        toast(`Selected ${count} connected pieces`, 'success');
      },
      onCursorMove: (gx, gy) => {
        sendWs({ type: 'cursor_move', x: gx, y: gy });
      },
      onPiecesGrab: (pieceIds) => {
        sendWs({ type: 'pieces_grab', pieceIds });
      },
      onPiecesMove: (pieces) => {
        sendWs({ type: 'pieces_move', pieces });
      },
      onPiecesDrop: (payload) => {
        if (payload.newLinks > 0 && payload.snappedCount === 0) {
          toast('Pieces connected! Hold to drag them together.');
        }
        sendWs({ type: 'pieces_drop', ...payload });
      },
      onComplete: ({ moves }) => {
        if (state.room) return; // multiplayer room handles authoritative completion broadcast
        handleSoloCompletion(moves);
      }
    }
  });

  // ---------- Timer ----------
  function resetTimer(initialElapsedMs = 0) {
    state.startedAt = Date.now() - initialElapsedMs;
    state.elapsedMs = initialElapsedMs;
    state.completed = false;
    $('hud-timer').textContent = formatTime(initialElapsedMs);
  }

  function startTimerLoop() {
    if (state.timerInterval) clearInterval(state.timerInterval);
    state.timerInterval = setInterval(() => {
      if (state.completed) return;
      state.elapsedMs = Date.now() - state.startedAt;
      $('hud-timer').textContent = formatTime(state.elapsedMs);
    }, 500);
  }

  // ---------- Auth / SSO ----------
  async function loadAuth() {
    try {
      const res = await fetch('/api/auth/me');
      const data = await res.json();
      state.user = data.user;
      state.providers = data.providers || state.providers;
      if (state.user) {
        state.localName = state.user.name;
      } else {
        state.localName = localStorage.getItem('tessera_name') || 'Guest Player';
      }
      updateAuthUI();
    } catch (err) {
      console.warn('Auth check failed:', err);
    }
  }

  function updateAuthUI() {
    const authBtn = $('auth-btn');
    const chip = $('user-chip');
    const mpName = $('mp-name-input');
    if (mpName && !mpName.value) mpName.value = state.user?.name || localStorage.getItem('tessera_name') || '';

    // Provider live badges
    const gStatus = $('google-sso-status');
    const ghStatus = $('github-sso-status');
    const gemBadge = $('gemini-status-badge');
    if (gStatus) {
      gStatus.textContent = state.providers.google ? 'Live OAuth' : 'Env not set';
      gStatus.classList.toggle('is-live', state.providers.google);
    }
    if (ghStatus) {
      ghStatus.textContent = state.providers.github ? 'Live OAuth' : 'Env not set';
      ghStatus.classList.toggle('is-live', state.providers.github);
    }
    if (gemBadge) {
      gemBadge.textContent = state.providers.gemini ? 'Gemini AI Live' : 'Instant Studio Fallback';
      gemBadge.classList.toggle('is-live', state.providers.gemini);
    }

    if (state.user) {
      authBtn.classList.add('is-hidden');
      chip.classList.remove('is-hidden');
      renderAvatarEl($('user-avatar'), state.user);
      $('user-name').textContent = state.user.name;

      $('auth-signed-out-view').classList.add('is-hidden');
      $('auth-signed-in-view').classList.remove('is-hidden');
      renderAvatarEl($('account-avatar'), state.user);
      $('account-name').textContent = state.user.name;
      $('account-email').textContent = state.user.email || 'Connected account';
      $('account-provider').textContent = `SSO · ${state.user.provider.toUpperCase()}`;
    } else {
      authBtn.classList.remove('is-hidden');
      chip.classList.add('is-hidden');
      $('auth-signed-out-view').classList.remove('is-hidden');
      $('auth-signed-in-view').classList.add('is-hidden');
    }

    sendWs({
      type: 'update_profile',
      name: state.user?.name || state.localName,
      color: state.user?.color,
      avatar: state.user?.avatar || ''
    });
  }

  // ---------- Puzzles & Gallery ----------
  async function loadPuzzles() {
    try {
      const res = await fetch('/api/puzzles');
      const data = await res.json();
      state.puzzles = data.puzzles || [];
      if (data.geminiConfigured !== undefined) {
        state.providers.gemini = data.geminiConfigured;
        updateAuthUI();
      }
      renderGallery();
      if (!state.currentPuzzle && state.puzzles.length > 0 && !state.room) {
        startPuzzle(state.puzzles[0], state.gridSize, { skipRoomSync: true });
      }
    } catch (err) {
      toast('Could not load puzzles.', 'warn');
    }
  }

  function updateGridSelectors(size) {
    state.gridSize = size;
    document.querySelectorAll('#quick-grid-pills .grid-pill').forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.dataset.grid) === size);
    });
    document.querySelectorAll('#modal-grid-choices .grid-choice').forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.dataset.grid) === size);
    });
    $('current-grid-label').textContent = `${size}×${size} · ${size * size} pcs`;
  }

  function renderGallery() {
    const grid = $('puzzle-grid');
    grid.innerHTML = '';
    for (const p of state.puzzles) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `puzzle-card${state.currentPuzzle?.id === p.id ? ' is-selected' : ''}`;
      const badge = p.source === 'gemini' ? 'Gemini AI' : p.source === 'procedural' ? 'Studio AI' : p.source === 'upload' ? 'Photo' : '';
      card.innerHTML = `
        ${badge ? `<span class="puzzle-card-badge">${escapeHtml(badge)}</span>` : ''}
        <img src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(p.title)}" loading="lazy" />
        <div class="puzzle-card-info">
          <div class="puzzle-card-name">${escapeHtml(p.title)}</div>
          <div class="puzzle-card-theme">${escapeHtml(p.theme || 'Puzzle')}</div>
        </div>
      `;
      card.addEventListener('click', () => {
        startPuzzle(p, state.gridSize);
        closeModal('gallery-modal');
      });
      grid.appendChild(card);
    }
  }

  function startPuzzle(puzzle, gridSize, options = {}) {
    state.currentPuzzle = puzzle;
    updateGridSelectors(gridSize);
    $('current-puzzle-thumb').src = puzzle.imageUrl;
    $('current-puzzle-title').textContent = puzzle.title;
    $('peek-img').src = puzzle.imageUrl;
    $('victory-img').src = puzzle.imageUrl;

    if (state.room && !options.skipRoomSync) {
      sendWs({
        type: 'room_update_puzzle',
        puzzleId: puzzle.id,
        gridCols: gridSize,
        gridRows: gridSize
      });
      return;
    }

    resetTimer(options.elapsedMs || 0);
    engine.loadPuzzle({
      imageUrl: puzzle.imageUrl,
      aspect: puzzle.aspect || 4 / 3,
      cols: gridSize,
      rows: gridSize,
      seed: options.seed || null,
      pieces: options.pieces || null,
      connections: options.connections || null,
      moves: options.moves || 0,
      completed: options.completed || false
    });
    renderGallery();
  }

  // ---------- Gemini Random Generation ----------
  async function generateRandomPuzzle() {
    const btn = $('gemini-generate-btn');
    const promptInput = $('gemini-prompt-input');
    const noticeEl = $('gemini-notice');
    const origText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Creating…`;
    noticeEl.classList.add('is-hidden');

    try {
      const data = await fetchJson('/api/generate-puzzle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: promptInput.value.trim() })
      });
      if (!data.puzzle) {
        throw new Error('Could not generate puzzle');
      }
      state.puzzles.unshift(data.puzzle);
      renderGallery();
      if (data.notice) {
        noticeEl.textContent = data.notice;
        noticeEl.classList.remove('is-hidden');
      }
      startPuzzle(data.puzzle, state.gridSize);
      closeModal('gallery-modal');
      toast(
        data.source === 'gemini'
          ? `Gemini created "${data.puzzle.title}"!`
          : `Created "${data.puzzle.title}"!`,
        'success'
      );
      promptInput.value = '';
    } catch (err) {
      noticeEl.textContent = err.message;
      noticeEl.classList.remove('is-hidden');
      toast('Generation failed. Try again.', 'warn');
    } finally {
      btn.disabled = false;
      btn.innerHTML = origText;
    }
  }

  // ---------- Completion & Leaderboard ----------
  async function handleSoloCompletion(moves) {
    state.completed = true;
    const elapsed = Date.now() - state.startedAt;
    state.elapsedMs = elapsed;
    $('victory-title').textContent = 'Puzzle Complete!';
    $('victory-subtitle').textContent = `${state.currentPuzzle.title} · ${state.gridSize}×${state.gridSize} solved cleanly.`;
    $('victory-time').textContent = formatTime(elapsed);
    $('victory-moves').textContent = String(moves);
    $('victory-rank').textContent = '—';
    openModal('victory-modal');

    try {
      const res = await fetch('/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          puzzleId: state.currentPuzzle.id,
          gridCols: state.gridSize,
          gridRows: state.gridSize,
          timeMs: elapsed,
          moves,
          mode: 'solo',
          playerCount: 1,
          userName: state.user?.name || localStorage.getItem('tessera_name') || 'Guest Player'
        })
      });
      const data = await res.json();
      if (data.rank) {
        $('victory-rank').textContent = `#${data.rank}`;
      }
    } catch (err) {
      console.warn('Could not save leaderboard score:', err);
    }
  }

  async function loadLeaderboard() {
    const grid = $('lb-grid-filter').value;
    const mode = $('lb-mode-filter').value;
    const q = $('lb-search-input').value.trim();
    const tbody = $('lb-tbody');
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--ink-muted);padding:24px">Loading ranks…</td></tr>`;

    try {
      const params = new URLSearchParams({ grid, mode, q });
      const data = await fetchJson(`/api/leaderboard?${params.toString()}`);
      const entries = data.entries || [];
      if (entries.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--ink-muted);padding:24px">No scores yet for this filter. Complete a puzzle to claim #1!</td></tr>`;
        return;
      }
      tbody.innerHTML = entries
        .map((e, idx) => `
          <tr>
            <td class="lb-rank">${idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}</td>
            <td>
              <div class="lb-player">
                <span class="avatar-circle" style="background:${escapeHtml(e.userColor || '#b87a1e')}">
                  ${e.userAvatar ? `<img src="${escapeHtml(e.userAvatar)}" alt="" />` : escapeHtml(initials(e.userName))}
                </span>
                <span>${escapeHtml(e.userName)}</span>
              </div>
            </td>
            <td>${escapeHtml(e.puzzleTitle)}</td>
            <td style="font-family:var(--font-mono);font-size:12px">${escapeHtml(e.gridKey)}</td>
            <td><span class="lb-tag${e.mode === 'multi' ? ' is-multi' : ''}">${e.mode === 'multi' ? `Team (${e.playerCount})` : 'Solo'}</span></td>
            <td class="lb-time">${formatTime(e.timeMs)}</td>
            <td style="font-family:var(--font-mono);color:var(--ink-secondary)">${e.moves}</td>
          </tr>
        `)
        .join('');
    } catch {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--accent-terra);padding:24px">Failed to load leaderboard.</td></tr>`;
    }
  }

  // ---------- WebSocket Multiplayer ----------
  function connectWs() {
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    state.ws = ws;

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      handleWsMessage(msg);
    };

    ws.onclose = () => {
      setTimeout(() => {
        if (state.room) connectWs();
      }, 2200);
    };
  }

  function sendWs(payload) {
    if (!state.room && payload.type !== 'create_room' && payload.type !== 'join_room' && payload.type !== 'update_profile') {
      return;
    }
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(payload));
    }
  }

  function ensureWsOpen(cb) {
    connectWs();
    if (state.ws.readyState === WebSocket.OPEN) {
      cb();
      return;
    }
    state.ws.addEventListener('open', cb, { once: true });
  }

  function handleWsMessage(msg) {
    if (msg.type === 'connected') {
      state.localPlayerId = msg.playerId;
      return;
    }

    if (msg.type === 'room_error') {
      $('room-error-msg').textContent = msg.error;
      $('room-error-msg').classList.remove('is-hidden');
      return;
    }

    if (msg.type === 'room_joined') {
      $('room-error-msg').classList.add('is-hidden');
      state.room = msg.room;
      state.localPlayerId = msg.you || state.localPlayerId;
      engine.setRemotePlayerColors(msg.room.players);
      startPuzzle(msg.room.puzzle, msg.room.gridCols, {
        skipRoomSync: true,
        seed: msg.room.seed,
        pieces: msg.room.pieces,
        connections: msg.room.connections,
        moves: msg.room.moves,
        elapsedMs: msg.room.elapsedMs,
        completed: msg.room.completed
      });
      // Update URL cleanly without reload for easy invite copying
      const url = new URL(window.location.href);
      url.searchParams.set('room', msg.room.code);
      window.history.replaceState({}, '', url.toString());

      renderRoomUI();
      renderChatHistory(msg.room.chat || []);
      toast(`Joined room ${msg.room.code}`, 'success');
      return;
    }

    if (msg.type === 'room_left') {
      clearRemoteCursors();
      state.room = null;
      const url = new URL(window.location.href);
      url.searchParams.delete('room');
      window.history.replaceState({}, '', url.toString());
      renderRoomUI();
      toast('Left multiplayer room.');
      return;
    }

    if (!state.room) return;

    if (msg.type === 'player_joined' || msg.type === 'player_left' || msg.type === 'players_updated') {
      state.room.players = msg.players;
      if (msg.hostId) state.room.hostId = msg.hostId;
      engine.setRemotePlayerColors(msg.players);
      if (msg.type === 'player_joined' && msg.player) {
        toast(`${msg.player.name} joined the board!`, 'success');
      }
      if (msg.type === 'player_left' && msg.playerId) {
        removeRemoteCursor(msg.playerId);
      }
      renderRoomUI();
      return;
    }

    if (msg.type === 'cursor_move') {
      updateRemoteCursor(msg);
      return;
    }

    if (msg.type === 'pieces_grabbed') {
      engine.setRemoteGrab(msg.playerId, msg.pieceIds, msg.color);
      return;
    }

    if (msg.type === 'pieces_released') {
      engine.releaseRemotePieces(msg.pieceIds);
      return;
    }

    if (msg.type === 'pieces_moved') {
      engine.applyRoomSync(msg.pieces);
      return;
    }

    if (msg.type === 'pieces_dropped') {
      engine.applyRoomSync(msg.pieces, msg.connections, msg.moves);
      if (msg.snappedCount > 0) window.TesseraSound?.playSnap();
      else if (msg.newLinks > 0) window.TesseraSound?.playLink();
      return;
    }

    if (msg.type === 'room_reset') {
      state.room = msg.room;
      startPuzzle(msg.room.puzzle, msg.room.gridCols, {
        skipRoomSync: true,
        seed: msg.room.seed,
        pieces: msg.room.pieces,
        connections: msg.room.connections,
        moves: 0,
        elapsedMs: 0,
        completed: false
      });
      toast(`${msg.byName || 'Host'} updated the puzzle.`);
      return;
    }

    if (msg.type === 'room_completed') {
      state.completed = true;
      state.elapsedMs = msg.elapsedMs;
      engine.celebrateCompletion();
      $('victory-title').textContent = 'Team Victory!';
      $('victory-subtitle').textContent = `Solved together with ${msg.players.length} player${msg.players.length > 1 ? 's' : ''}!`;
      $('victory-time').textContent = formatTime(msg.elapsedMs);
      $('victory-moves').textContent = String(msg.moves);
      $('victory-rank').textContent = 'Saved';
      openModal('victory-modal');
      return;
    }

    if (msg.type === 'room_reaction') {
      spawnReaction(msg.emoji);
      return;
    }

    if (msg.type === 'room_chat' && msg.message) {
      appendChatMessage(msg.message);
    }
  }

  function renderRoomUI() {
    const inRoom = Boolean(state.room);
    $('room-lobby-view').classList.toggle('is-hidden', inRoom);
    $('room-active-view').classList.toggle('is-hidden', !inRoom);
    $('room-strip').classList.toggle('is-hidden', !inRoom);
    $('room-btn-label').textContent = inRoom ? state.room.code : 'Play Together';
    $('open-room-btn').classList.toggle('btn-sage', inRoom);
    $('open-room-btn').classList.toggle('btn-ghost', !inRoom);

    if (!inRoom) return;

    $('active-room-code').textContent = state.room.code;
    $('room-strip-code').textContent = state.room.code;
    $('room-player-count').textContent = String(state.room.players.length);

    $('room-avatars').innerHTML = state.room.players
      .slice(0, 5)
      .map((p) => `<span class="avatar-circle" title="${escapeHtml(p.name)}" style="background:${escapeHtml(p.color)}">${p.avatar ? `<img src="${escapeHtml(p.avatar)}" alt="" />` : escapeHtml(initials(p.name))}</span>`)
      .join('');

    $('room-player-list').innerHTML = state.room.players
      .map((p) => `
        <div class="player-row">
          <div style="display:flex;align-items:center;gap:10px">
            <span class="avatar-circle" style="background:${escapeHtml(p.color)}">${p.avatar ? `<img src="${escapeHtml(p.avatar)}" alt="" />` : escapeHtml(initials(p.name))}</span>
            <span style="font-weight:600">${escapeHtml(p.name)}${p.id === state.localPlayerId ? ' (You)' : ''}</span>
          </div>
          ${p.isHost ? '<span class="sso-status is-live">Host</span>' : '<span class="sso-status">Player</span>'}
        </div>
      `)
      .join('');
  }

  function renderChatHistory(items) {
    const box = $('room-chat-messages');
    box.innerHTML = '';
    if (items.length === 0) {
      box.innerHTML = `<div style="color:var(--ink-muted);text-align:center;margin:auto 0">Share the invite link to start collaborating!</div>`;
      return;
    }
    items.forEach(appendChatMessage);
  }

  function appendChatMessage(m) {
    const box = $('room-chat-messages');
    const placeholder = box.querySelector('div[style*="text-align:center"]');
    if (placeholder) placeholder.remove();
    const row = document.createElement('div');
    row.innerHTML = `<strong style="color:${escapeHtml(m.color)}">${escapeHtml(m.name)}:</strong> ${escapeHtml(m.text)}`;
    box.appendChild(row);
    box.scrollTop = box.scrollHeight;
  }

  function updateRemoteCursor({ playerId, name, color, x, y }) {
    let el = state.remoteCursors.get(playerId);
    if (!el) {
      el = document.createElement('div');
      el.className = 'remote-cursor';
      el.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="${escapeHtml(color)}" stroke="#ffffff" stroke-width="2">
          <path d="M5 3l14 9-6 1.5-3 6.5L5 3z"/>
        </svg>
        <span class="remote-cursor-tag" style="background:${escapeHtml(color)}">${escapeHtml(name)}</span>
      `;
      $('cursors-layer').appendChild(el);
      state.remoteCursors.set(playerId, el);
    }
    const sx = engine.gridRect.x + x * engine.gridRect.cellW;
    const sy = engine.gridRect.y + y * engine.gridRect.cellH;
    el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px)`;
  }

  function removeRemoteCursor(playerId) {
    const el = state.remoteCursors.get(playerId);
    if (el) {
      el.remove();
      state.remoteCursors.delete(playerId);
    }
  }

  function clearRemoteCursors() {
    for (const el of state.remoteCursors.values()) el.remove();
    state.remoteCursors.clear();
  }

  function spawnReaction(emoji) {
    const el = document.createElement('div');
    el.className = 'reaction-burst';
    el.textContent = emoji;
    el.style.left = `${22 + Math.random() * 56}%`;
    $('reactions-layer').appendChild(el);
    setTimeout(() => el.remove(), 2100);
  }

  // ---------- Bind DOM Events ----------
  function bindUI() {
    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('is-hidden');
      });
    });

    // Top bar actions
    $('brand-btn').addEventListener('click', () => openModal('gallery-modal'));
    $('open-gallery-btn').addEventListener('click', () => openModal('gallery-modal'));
    $('open-gemini-btn').addEventListener('click', () => {
      openModal('gallery-modal');
      setTimeout(() => $('gemini-prompt-input').focus(), 120);
    });
    $('open-room-btn').addEventListener('click', () => openModal('room-modal'));
    $('open-leaderboard-btn').addEventListener('click', () => {
      openModal('leaderboard-modal');
      loadLeaderboard();
    });
    $('auth-btn').addEventListener('click', () => openModal('auth-modal'));
    $('user-chip').addEventListener('click', () => openModal('auth-modal'));

    // Grid size selectors (dock + modal)
    const onPickGrid = (size) => {
      if (state.currentPuzzle) startPuzzle(state.currentPuzzle, size);
    };
    document.querySelectorAll('#quick-grid-pills .grid-pill').forEach((btn) => {
      btn.addEventListener('click', () => onPickGrid(Number(btn.dataset.grid)));
    });
    document.querySelectorAll('#modal-grid-choices .grid-choice').forEach((btn) => {
      btn.addEventListener('click', () => onPickGrid(Number(btn.dataset.grid)));
    });

    // Dock controls
    $('toggle-group-btn').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      const on = !btn.classList.contains('is-active');
      btn.classList.toggle('is-active', on);
      engine.setGroupMode(on);
      toast(on ? 'Group drag mode ON — drag moves whole cluster' : 'Single piece drag — hold to grab connected group');
    });

    $('toggle-ghost-btn').addEventListener('click', (e) => {
      const mode = engine.cycleGhostMode();
      e.currentTarget.classList.toggle('is-active', mode > 0);
      $('ghost-label').textContent = mode === 0 ? 'Guide' : mode === 1 ? 'Ghost' : 'Strong';
    });

    $('toggle-peek-btn').addEventListener('click', (e) => {
      const card = $('peek-card');
      const hidden = card.classList.toggle('is-hidden');
      e.currentTarget.classList.toggle('is-active', !hidden);
    });
    $('peek-close-btn').addEventListener('click', () => {
      $('peek-card').classList.add('is-hidden');
      $('toggle-peek-btn').classList.remove('is-active');
    });

    $('hint-btn').addEventListener('click', () => {
      const c = engine.triggerHint();
      if (c) toast(`Highlighted slot (${c.col + 1}, ${c.row + 1})`);
    });

    $('shuffle-btn').addEventListener('click', () => {
      if (state.room) {
        sendWs({ type: 'room_shuffle' });
      } else if (state.currentPuzzle) {
        startPuzzle(state.currentPuzzle, state.gridSize);
        toast('Board shuffled!');
      }
    });

    $('sound-btn').addEventListener('click', (e) => {
      const on = window.TesseraSound.toggle();
      e.currentTarget.classList.toggle('is-active', on);
      $('sound-icon-on').classList.toggle('is-hidden', !on);
      $('sound-icon-off').classList.toggle('is-hidden', on);
    });

    // Tray filters
    document.querySelectorAll('.tray-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tray-filter-btn').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        engine.setTrayFilter(btn.dataset.filter);
      });
    });

    // Gemini AI Generator
    $('gemini-generate-btn').addEventListener('click', generateRandomPuzzle);
    $('gemini-prompt-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') generateRandomPuzzle();
    });
    document.querySelectorAll('.theme-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $('gemini-prompt-input').value = chip.dataset.prompt;
        generateRandomPuzzle();
      });
    });

    // Custom photo upload
    $('upload-photo-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const data = await fetchJson('/api/puzzles/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: file.name.replace(/\.[^.]+$/, '').slice(0, 32),
              dataUrl: reader.result
            })
          });
          state.puzzles.unshift(data.puzzle);
          renderGallery();
          startPuzzle(data.puzzle, state.gridSize);
          closeModal('gallery-modal');
          toast('Custom photo loaded!', 'success');
        } catch (err) {
          toast(err.message, 'warn');
        }
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    // SSO Auth Actions
    $('sso-google-btn').addEventListener('click', () => {
      if (!state.providers.google) {
        toast('Set GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET to enable live Google SSO. Use Instant Demo SSO below.', 'warn');
        return;
      }
      window.location.href = '/api/auth/google';
    });

    $('sso-github-btn').addEventListener('click', () => {
      if (!state.providers.github) {
        toast('Set GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET to enable live GitHub SSO. Use Instant Demo SSO below.', 'warn');
        return;
      }
      window.location.href = '/api/auth/github';
    });

    $('demo-sso-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('demo-name-input').value.trim();
      const email = $('demo-email-input').value.trim();
      if (!name) return;
      try {
        const data = await fetchJson('/api/auth/demo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email })
        });
        state.user = data.user;
        state.localName = data.user.name;
        localStorage.setItem('tessera_name', data.user.name);
        updateAuthUI();
        closeModal('auth-modal');
        toast(`Signed in as ${data.user.name}`, 'success');
      } catch (err) {
        toast(err.message, 'warn');
      }
    });

    $('logout-btn').addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
      state.user = null;
      updateAuthUI();
      closeModal('auth-modal');
      toast('Signed out.');
    });

    // Leaderboard filters
    $('lb-grid-filter').addEventListener('change', loadLeaderboard);
    $('lb-mode-filter').addEventListener('change', loadLeaderboard);
    $('lb-search-input').addEventListener('input', () => {
      clearTimeout(state._lbSearchTimer);
      state._lbSearchTimer = setTimeout(loadLeaderboard, 200);
    });

    // Multiplayer actions
    $('create-room-btn').addEventListener('click', () => {
      const name = $('mp-name-input').value.trim() || state.user?.name || 'Host Player';
      state.localName = name;
      localStorage.setItem('tessera_name', name);
      const snap = engine.getStateSnapshot();
      ensureWsOpen(() => {
        sendWs({
          type: 'create_room',
          name,
          puzzleId: state.currentPuzzle?.id,
          gridCols: state.gridSize,
          gridRows: state.gridSize,
          initialSeed: snap.seed,
          initialPieces: snap.pieces,
          initialConnections: snap.connections,
          initialMoves: snap.moves
        });
      });
    });

    $('join-room-btn').addEventListener('click', () => {
      const code = $('join-code-input').value.trim().toUpperCase();
      const name = $('mp-name-input').value.trim() || state.user?.name || 'Guest Player';
      if (!code) {
        $('room-error-msg').textContent = 'Enter a room code to join.';
        $('room-error-msg').classList.remove('is-hidden');
        return;
      }
      state.localName = name;
      localStorage.setItem('tessera_name', name);
      ensureWsOpen(() => {
        sendWs({ type: 'join_room', code, name });
      });
    });

    $('copy-room-link-btn').addEventListener('click', async () => {
      const url = `${window.location.origin}/?room=${state.room?.code || ''}`;
      try {
        await navigator.clipboard.writeText(url);
        toast('Invite link copied!', 'success');
      } catch {
        toast(`Share code: ${state.room?.code || ''}`);
      }
    });

    $('leave-room-btn').addEventListener('click', () => {
      sendWs({ type: 'leave_room' });
    });

    $('room-chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('room-chat-input');
      const text = input.value.trim();
      if (!text) return;
      sendWs({ type: 'room_chat', text });
      input.value = '';
    });

    document.querySelectorAll('.react-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        sendWs({ type: 'room_reaction', emoji: btn.dataset.emoji });
      });
    });

    // Victory modal buttons
    $('victory-lb-btn').addEventListener('click', () => {
      closeModal('victory-modal');
      openModal('leaderboard-modal');
      $('lb-grid-filter').value = `${state.gridSize}x${state.gridSize}`;
      loadLeaderboard();
    });
    $('victory-next-btn').addEventListener('click', () => {
      closeModal('victory-modal');
      openModal('gallery-modal');
    });
  }

  // ---------- Boot ----------
  async function boot() {
    bindUI();
    connectWs();
    startTimerLoop();
    await loadAuth();
    await loadPuzzles();

    // Handle URL flags
    const params = new URLSearchParams(window.location.search);
    if (params.get('auth') === 'success') {
      toast('Signed in with SSO!', 'success');
      params.delete('auth');
      window.history.replaceState({}, '', `${window.location.pathname}${params.toString() ? `?${params}` : ''}`);
    } else if (params.get('authError')) {
      toast(`SSO sign-in: ${params.get('authError').replace(/_/g, ' ')}`, 'warn');
      params.delete('authError');
      window.history.replaceState({}, '', `${window.location.pathname}${params.toString() ? `?${params}` : ''}`);
    }

    const roomParam = params.get('room');
    if (roomParam) {
      ensureWsOpen(() => {
        sendWs({ type: 'join_room', code: roomParam.toUpperCase(), name: state.localName });
      });
    }
  }

  boot();
})();
