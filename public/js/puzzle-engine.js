(function () {
  'use strict';

  const LONG_PRESS_MS = 350;
  const LONG_PRESS_MOVE_LIMIT = 9; // px before cancelling pending long-press
  const HOME_SNAP_TOL = 0.36; // normalized grid-cell distance
  const NEIGHBOR_SNAP_TOL = 0.3; // normalized grid-cell distance
  const GRID_SLOT_SNAP_TOL = 0.42;

  function seededRandom(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function connKey(a, b) {
    return a < b ? `${a}:${b}` : `${b}:${a}`;
  }

  /**
   * Build a single jigsaw piece Path2D centered around [0..w, 0..h] with curved Bezier tabs/blanks.
   * edge value: 0 = flat border, +1 = outward tab, -1 = inward blank.
   */
  function buildPiecePath(w, h, edges) {
    const p = new Path2D();
    const tabX = Math.min(w, h) * 0.21;
    const tabY = Math.min(w, h) * 0.21;

    p.moveTo(0, 0);

    // Top edge (left -> right)
    if (edges.top === 0) {
      p.lineTo(w, 0);
    } else {
      const dir = -edges.top; // outward top is -y
      const s = dir * tabY;
      p.lineTo(w * 0.34, 0);
      p.bezierCurveTo(w * 0.41, 0, w * 0.36, s * 0.92, w * 0.5, s * 0.98);
      p.bezierCurveTo(w * 0.64, s * 0.92, w * 0.59, 0, w * 0.66, 0);
      p.lineTo(w, 0);
    }

    // Right edge (top -> bottom)
    if (edges.right === 0) {
      p.lineTo(w, h);
    } else {
      const dir = edges.right; // outward right is +x
      const s = dir * tabX;
      p.lineTo(w, h * 0.34);
      p.bezierCurveTo(w, h * 0.41, w + s * 0.92, h * 0.36, w + s * 0.98, h * 0.5);
      p.bezierCurveTo(w + s * 0.92, h * 0.64, w, h * 0.59, w, h * 0.66);
      p.lineTo(w, h);
    }

    // Bottom edge (right -> left)
    if (edges.bottom === 0) {
      p.lineTo(0, h);
    } else {
      const dir = edges.bottom; // outward bottom is +y
      const s = dir * tabY;
      p.lineTo(w * 0.66, h);
      p.bezierCurveTo(w * 0.59, h, w * 0.64, h + s * 0.92, w * 0.5, h + s * 0.98);
      p.bezierCurveTo(w * 0.36, h + s * 0.92, w * 0.41, h, w * 0.34, h);
      p.lineTo(0, h);
    }

    // Left edge (bottom -> top)
    if (edges.left === 0) {
      p.lineTo(0, 0);
    } else {
      const dir = -edges.left; // outward left is -x
      const s = dir * tabX;
      p.lineTo(0, h * 0.66);
      p.bezierCurveTo(0, h * 0.59, s * 0.92, h * 0.64, s * 0.98, h * 0.5);
      p.bezierCurveTo(s * 0.92, h * 0.36, 0, h * 0.41, 0, h * 0.34);
      p.lineTo(0, 0);
    }

    p.closePath();
    return p;
  }

  class JigsawEngine {
    constructor({ canvas, trayEl, stageEl, callbacks = {} }) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.trayEl = trayEl;
      this.stageEl = stageEl;
      this.cb = callbacks;

      this.sound = window.TesseraSound;
      this.cols = 4;
      this.rows = 4;
      this.seed = 42;
      this.image = null;
      this.imageReady = false;
      this.imageUrl = '';
      this.aspect = 4 / 3;

      this.pieces = [];
      this.pieceEdges = new Map();
      this.connections = new Set();
      this.moves = 0;
      this.completed = false;

      // Visual options
      this.ghostMode = 1; // 0 = off, 1 = 0.16, 2 = 0.34
      this.groupMode = false; // toolbar toggle for instant group drag
      this.trayFilter = 'all'; // 'all' | 'edges' | 'inner'

      // Layout metrics (computed on resize)
      this.viewW = 800;
      this.viewH = 600;
      this.dpr = 1;
      this.gridRect = { x: 100, y: 80, w: 600, h: 450, cellW: 150, cellH: 112.5 };
      this.pathCacheKey = '';
      this.pathCache = new Map();

      // Pointer & Long-press interaction state
      this.activePointerId = null;
      this.dragIds = [];
      this.dragStartScreen = { x: 0, y: 0 };
      this.dragOffsetPieces = new Map(); // pieceId -> { dx, dy } from pointer in grid units
      this.isDragging = false;
      this.dragStartedFromTray = false;
      this.longPressTimer = null;
      this.longPressOrigin = null; // { x, y, pieceId, startTime }
      this.longPressActivated = false;
      this.hoverPieceId = null;
      this.groupPulse = null; // { ids: Set, startTime }
      this.hintHighlight = null; // { pieceId, col, row, startTime }
      this.ripples = []; // { x, y, color, startTime, maxR }
      this.particles = []; // confetti / snap sparkles
      this.remoteColors = new Map(); // playerId -> color
      this.lastMoveEmit = 0;
      this.lastCursorEmit = 0;
      this.trayDragPending = null;

      // Bound listeners
      this._rafId = null;
      this._bindEvents();
      this.resize();
      this._startLoop();
    }

    _bindEvents() {
      this.canvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
      window.addEventListener('pointermove', (e) => this._onPointerMove(e));
      window.addEventListener('pointerup', (e) => this._onPointerUp(e));
      window.addEventListener('pointercancel', (e) => this._onPointerUp(e));
      this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.stageEl);
    }

    destroy() {
      if (this._rafId) cancelAnimationFrame(this._rafId);
      if (this.resizeObserver) this.resizeObserver.disconnect();
      this._cancelLongPress();
    }

    resize() {
      const rect = this.stageEl.getBoundingClientRect();
      this.viewW = Math.max(200, Math.round(rect.width));
      this.viewH = Math.max(200, Math.round(rect.height));
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.canvas.width = Math.round(this.viewW * this.dpr);
      this.canvas.height = Math.round(this.viewH * this.dpr);
      this.canvas.style.width = `${this.viewW}px`;
      this.canvas.style.height = `${this.viewH}px`;

      // Compute fixed grid frame with comfortable surrounding table margin
      const padX = Math.max(48, Math.min(120, this.viewW * 0.1));
      const padTop = this.viewW < 640 ? 64 : 74;
      const padBottom = this.viewW < 640 ? 78 : 88;
      const availW = Math.max(160, this.viewW - padX * 2);
      const availH = Math.max(140, this.viewH - padTop - padBottom);

      let w = availW;
      let h = w / this.aspect;
      if (h > availH) {
        h = availH;
        w = h * this.aspect;
      }

      const x = Math.round((this.viewW - w) / 2);
      const y = Math.round(padTop + (availH - h) / 2);
      this.gridRect = {
        x,
        y,
        w,
        h,
        cellW: w / this.cols,
        cellH: h / this.rows
      };
      this.pathCacheKey = '';
    }

    _generateEdges() {
      this.pieceEdges.clear();
      const rand = seededRandom(this.seed);
      // Horizontal shared edges between (r, c) and (r+1, c)
      const hEdges = Array.from({ length: this.rows + 1 }, () => Array(this.cols).fill(0));
      for (let r = 1; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) {
          hEdges[r][c] = rand() > 0.5 ? 1 : -1;
        }
      }
      // Vertical shared edges between (r, c) and (r, c+1)
      const vEdges = Array.from({ length: this.rows }, () => Array(this.cols + 1).fill(0));
      for (let r = 0; r < this.rows; r++) {
        for (let c = 1; c < this.cols; c++) {
          vEdges[r][c] = rand() > 0.5 ? 1 : -1;
        }
      }

      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) {
          const id = r * this.cols + c;
          this.pieceEdges.set(id, {
            top: r === 0 ? 0 : -hEdges[r][c],
            bottom: r === this.rows - 1 ? 0 : hEdges[r + 1][c],
            left: c === 0 ? 0 : -vEdges[r][c],
            right: c === this.cols - 1 ? 0 : vEdges[r][c + 1]
          });
        }
      }
      this.pathCacheKey = '';
    }

    _ensurePathCache() {
      const key = `${this.seed}_${this.cols}x${this.rows}_${Math.round(this.gridRect.cellW)}x${Math.round(this.gridRect.cellH)}`;
      if (key === this.pathCacheKey) return;
      this.pathCacheKey = key;
      this.pathCache.clear();
      for (const piece of this.pieces) {
        const edges = this.pieceEdges.get(piece.id);
        this.pathCache.set(piece.id, buildPiecePath(this.gridRect.cellW, this.gridRect.cellH, edges));
      }
    }

    loadPuzzle({ imageUrl, aspect = 4 / 3, cols = 4, rows = 4, seed = null, pieces = null, connections = null, moves = 0, completed = false }) {
      this.cols = Math.max(2, Math.min(8, Math.round(cols)));
      this.rows = Math.max(2, Math.min(8, Math.round(rows)));
      this.aspect = aspect || 4 / 3;
      this.seed = seed || Math.floor(Math.random() * 1e9);
      this.moves = moves || 0;
      this.completed = Boolean(completed);
      this.dragIds = [];
      this.isDragging = false;
      this.hintHighlight = null;
      this.groupPulse = null;
      this.connections = new Set(Array.isArray(connections) ? connections : []);

      this._generateEdges();

      if (Array.isArray(pieces) && pieces.length === this.cols * this.rows) {
        this.pieces = pieces.map((p) => ({
          id: Number(p.id),
          col: Number(p.col),
          row: Number(p.row),
          x: Number(p.x) || 0,
          y: Number(p.y) || 0,
          inTray: Boolean(p.inTray),
          trayOrder: Number(p.trayOrder) || 0,
          placedCorrectly: Boolean(p.placedCorrectly),
          heldBy: p.heldBy || null
        }));
      } else {
        const rand = seededRandom(this.seed + 77);
        const slots = [];
        for (let r = 0; r < this.rows; r++) {
          for (let c = 0; c < this.cols; c++) slots.push({ col: c, row: r });
        }
        for (let i = slots.length - 1; i > 0; i--) {
          const j = Math.floor(rand() * (i + 1));
          [slots[i], slots[j]] = [slots[j], slots[i]];
        }
        this.pieces = slots.map((s, idx) => ({
          id: s.row * this.cols + s.col,
          col: s.col,
          row: s.row,
          x: 0,
          y: 0,
          inTray: true,
          trayOrder: idx,
          placedCorrectly: false,
          heldBy: null
        }));
      }

      this.resize();
      if (!this.imageCache) this.imageCache = new Map();
      this.imageUrl = imageUrl;

      const cached = this.imageCache.get(imageUrl);
      if (cached && cached.complete && cached.naturalWidth > 0) {
        this.image = cached;
        this.imageReady = true;
        this.aspect = Math.max(0.75, Math.min(1.85, cached.naturalWidth / cached.naturalHeight));
        this.resize();
        this.renderTray();
      } else {
        this.imageReady = false;
        const img = new Image();
        img.onload = () => {
          this.imageCache.set(imageUrl, img);
          if (this.imageUrl !== imageUrl) return;
          this.image = img;
          this.imageReady = true;
          if (img.naturalWidth && img.naturalHeight) {
            this.aspect = Math.max(0.75, Math.min(1.85, img.naturalWidth / img.naturalHeight));
            this.resize();
          }
          this.renderTray();
        };
        img.onerror = () => {
          console.warn('Failed to load puzzle image:', imageUrl);
        };
        img.src = imageUrl;
      }

      this.renderTray();
      this._emitProgress();
    }

    applyRoomSync(pieces, connections, moves) {
      if (Array.isArray(pieces)) {
        for (const u of pieces) {
          const p = this.pieces.find((it) => it.id === Number(u.id));
          if (!p) continue;
          // Don't overwrite piece the local user is actively dragging
          if (this.isDragging && this.dragIds.includes(p.id)) continue;
          if (u.x !== undefined) p.x = Number(u.x);
          if (u.y !== undefined) p.y = Number(u.y);
          if (u.inTray !== undefined) p.inTray = Boolean(u.inTray);
          if (u.placedCorrectly !== undefined) p.placedCorrectly = Boolean(u.placedCorrectly);
          if (u.heldBy !== undefined) p.heldBy = u.heldBy;
        }
      }
      if (Array.isArray(connections)) {
        this.connections = new Set(connections);
      }
      if (moves !== undefined) {
        this.moves = Number(moves);
      }
      this.renderTray();
      this._emitProgress();
    }

    setRemotePlayerColors(players) {
      this.remoteColors.clear();
      for (const p of players || []) {
        this.remoteColors.set(p.id, p.color);
      }
    }

    setRemoteGrab(playerId, pieceIds, color) {
      if (color) this.remoteColors.set(playerId, color);
      for (const id of pieceIds) {
        const p = this.pieces.find((it) => it.id === id);
        if (p) p.heldBy = playerId;
      }
    }

    releaseRemotePieces(pieceIds) {
      for (const id of pieceIds) {
        const p = this.pieces.find((it) => it.id === id);
        if (p) p.heldBy = null;
      }
    }

    setTrayFilter(filter) {
      this.trayFilter = filter;
      this.renderTray();
    }

    cycleGhostMode() {
      this.ghostMode = (this.ghostMode + 1) % 3;
      return this.ghostMode;
    }

    setGroupMode(on) {
      this.groupMode = Boolean(on);
    }

    triggerHint() {
      const candidate = this.pieces.find((p) => !p.placedCorrectly && p.inTray) || this.pieces.find((p) => !p.placedCorrectly);
      if (!candidate) return null;
      this.hintHighlight = {
        pieceId: candidate.id,
        col: candidate.col,
        row: candidate.row,
        startTime: performance.now()
      };
      // If in tray, pulse tray item smoothly
      const trayItem = this.trayEl.querySelector(`[data-piece-id="${candidate.id}"]`);
      if (trayItem) {
        trayItem.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        trayItem.style.outline = '3px solid #b87a1e';
        trayItem.style.background = '#fff7e6';
        setTimeout(() => {
          trayItem.style.outline = '';
          trayItem.style.background = '';
        }, 2800);
      }
      return candidate;
    }

    celebrateCompletion() {
      this.completed = true;
      this.sound?.playComplete();
      const colors = ['#c15b3e', '#d69833', '#2f6f4e', '#2e6f9e', '#faf3e0'];
      const cx = this.gridRect.x + this.gridRect.w / 2;
      const cy = this.gridRect.y + this.gridRect.h / 2;
      for (let i = 0; i < 90; i++) {
        const ang = Math.random() * Math.PI * 2;
        const speed = 2.5 + Math.random() * 8.5;
        this.particles.push({
          x: cx + (Math.random() - 0.5) * this.gridRect.w * 0.6,
          y: cy + (Math.random() - 0.5) * this.gridRect.h * 0.4,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed - 3.8,
          size: 5 + Math.random() * 6,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.25,
          color: colors[i % colors.length],
          alpha: 1,
          life: 1.6 + Math.random() * 1.1,
          age: 0
        });
      }
    }

    getStateSnapshot() {
      return {
        seed: this.seed,
        cols: this.cols,
        rows: this.rows,
        moves: this.moves,
        pieces: this.pieces.map((p) => ({ ...p })),
        connections: Array.from(this.connections)
      };
    }

    getConnectedCluster(pieceId) {
      const visited = new Set([pieceId]);
      const queue = [pieceId];
      while (queue.length > 0) {
        const cur = queue.shift();
        for (const edge of this.connections) {
          const [aStr, bStr] = edge.split(':');
          const a = Number(aStr);
          const b = Number(bStr);
          if (a === cur && !visited.has(b)) {
            visited.add(b);
            queue.push(b);
          } else if (b === cur && !visited.has(a)) {
            visited.add(a);
            queue.push(a);
          }
        }
      }
      return Array.from(visited);
    }

    hasConnectionsCount() {
      return this.connections.size;
    }

    _detachPiece(pieceId) {
      for (const key of Array.from(this.connections)) {
        const [aStr, bStr] = key.split(':');
        if (Number(aStr) === pieceId || Number(bStr) === pieceId) {
          this.connections.delete(key);
        }
      }
    }

    _isEdgePiece(piece) {
      return piece.row === 0 || piece.row === this.rows - 1 || piece.col === 0 || piece.col === this.cols - 1;
    }

    _screenToGrid(sx, sy) {
      return {
        gx: (sx - this.gridRect.x) / this.gridRect.cellW,
        gy: (sy - this.gridRect.y) / this.gridRect.cellH
      };
    }

    _gridToScreen(gx, gy) {
      return {
        sx: this.gridRect.x + gx * this.gridRect.cellW,
        sy: this.gridRect.y + gy * this.gridRect.cellH
      };
    }

    _hitTestPiece(sx, sy) {
      this._ensurePathCache();
      // Draw/hit-test top-most first: unlocked/loose pieces above correctly seated pieces
      const sorted = this.pieces
        .filter((p) => !p.inTray)
        .sort((a, b) => {
          const az = this.dragIds.includes(a.id) ? 3 : a.placedCorrectly ? 0 : 1;
          const bz = this.dragIds.includes(b.id) ? 3 : b.placedCorrectly ? 0 : 1;
          if (az !== bz) return az - bz;
          return a.id - b.id;
        });

      for (let i = sorted.length - 1; i >= 0; i--) {
        const piece = sorted[i];
        const pos = this._gridToScreen(piece.x, piece.y);
        const path = this.pathCache.get(piece.id);
        if (!path) continue;
        if (this.ctx.isPointInPath(path, (sx - pos.sx) * this.dpr / this.dpr, (sy - pos.sy) * this.dpr / this.dpr)) {
          return piece;
        }
      }
      return null;
    }

    _isPointOverTray(clientX, clientY) {
      const r = this.trayEl.parentElement.getBoundingClientRect();
      return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    }

    _startDragWithIds(ids, clientX, clientY, fromTray = false) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const { gx, gy } = this._screenToGrid(sx, sy);

      this.dragIds = ids;
      this.isDragging = true;
      this.dragStartedFromTray = fromTray;
      this.dragOffsetPieces.clear();

      for (const id of ids) {
        const p = this.pieces.find((it) => it.id === id);
        if (!p) continue;
        p.inTray = false;
        this.dragOffsetPieces.set(id, {
          dx: p.x - gx,
          dy: p.y - gy
        });
      }

      this.canvas.classList.add('is-dragging');
      this.cb.onPiecesGrab?.(ids);
      this.renderTray();
    }

    _onPointerDown(e) {
      if (e.button !== undefined && e.button !== 0) return;
      if (this.completed) return;

      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hit = this._hitTestPiece(sx, sy);
      if (!hit) return;
      if (hit.heldBy && hit.heldBy !== this.cb.getLocalPlayerId?.()) {
        return; // locked by teammate
      }

      e.preventDefault();
      this.activePointerId = e.pointerId;
      this.dragStartScreen = { x: e.clientX, y: e.clientY };
      this.longPressActivated = false;

      const cluster = this.getConnectedCluster(hit.id);
      const localId = this.cb.getLocalPlayerId?.();
      const clusterAllFree = cluster.every((cid) => {
        const cp = this.pieces.find((it) => it.id === cid);
        return cp && (!cp.heldBy || cp.heldBy === localId);
      });

      // Instant group drag when Shift is held OR Group toggle is active
      if ((e.shiftKey || this.groupMode) && cluster.length > 1 && clusterAllFree) {
        this._startDragWithIds(cluster, e.clientX, e.clientY, false);
        this.groupPulse = { ids: new Set(cluster), startTime: performance.now() };
        this.sound?.playGroupSelect();
        this.cb.onGroupSelected?.(cluster.length);
        return;
      }

      // Start normal single-piece drag candidate AND arm long-press if piece has interconnected neighbors!
      this.dragIds = [hit.id];
      this.pendingPieceId = hit.id;
      this.isDragging = false;

      if (cluster.length > 1 && clusterAllFree) {
        this.longPressOrigin = {
          x: sx,
          y: sy,
          clientX: e.clientX,
          clientY: e.clientY,
          pieceId: hit.id,
          cluster,
          startTime: performance.now()
        };
        this.longPressTimer = setTimeout(() => {
          if (!this.longPressOrigin || this.isDragging) return;
          this.longPressActivated = true;
          this.groupPulse = { ids: new Set(cluster), startTime: performance.now() };
          this.sound?.playGroupSelect();
          if (navigator.vibrate) {
            try { navigator.vibrate(25); } catch {}
          }
          this._startDragWithIds(cluster, this.longPressOrigin.clientX, this.longPressOrigin.clientY, false);
          this.cb.onGroupSelected?.(cluster.length);
          this.longPressOrigin = null;
        }, LONG_PRESS_MS);
      }
    }

    _cancelLongPress() {
      if (this.longPressTimer) {
        clearTimeout(this.longPressTimer);
        this.longPressTimer = null;
      }
      this.longPressOrigin = null;
    }

    _onPointerMove(e) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      // Broadcast normalized cursor position to multiplayer room
      const now = performance.now();
      if (sx >= 0 && sy >= 0 && sx <= this.viewW && sy <= this.viewH && now - this.lastCursorEmit > 45) {
        this.lastCursorEmit = now;
        const { gx, gy } = this._screenToGrid(sx, sy);
        this.cb.onCursorMove?.(gx, gy);
      }

      // If waiting to see if user wants a long-press or quick single drag
      if (this.activePointerId !== null && !this.isDragging && this.pendingPieceId !== null) {
        const dist = Math.hypot(e.clientX - this.dragStartScreen.x, e.clientY - this.dragStartScreen.y);
        if (dist > LONG_PRESS_MOVE_LIMIT) {
          this._cancelLongPress();
          // Single-piece drag detaches from neighbors cleanly so user has crisp control
          const singleId = this.pendingPieceId;
          this._detachPiece(singleId);
          this.sound?.playPickup();
          this._startDragWithIds([singleId], e.clientX, e.clientY, false);
        }
        return;
      }

      // Update active hover state
      if (!this.isDragging) {
        const hit = sx >= 0 && sy >= 0 && sx <= this.viewW && sy <= this.viewH ? this._hitTestPiece(sx, sy) : null;
        this.hoverPieceId = hit ? hit.id : null;
        this.canvas.style.cursor = hit ? 'grab' : 'default';
        return;
      }

      if (e.pointerId !== this.activePointerId && !this.dragStartedFromTray) return;

      const { gx, gy } = this._screenToGrid(sx, sy);
      const movedPayload = [];
      for (const id of this.dragIds) {
        const p = this.pieces.find((it) => it.id === id);
        const off = this.dragOffsetPieces.get(id);
        if (!p || !off) continue;
        p.x = gx + off.dx;
        p.y = gy + off.dy;
        p.inTray = false;
        p.placedCorrectly = false;
        movedPayload.push({ id: p.id, x: Number(p.x.toFixed(4)), y: Number(p.y.toFixed(4)) });
      }

      if (now - this.lastMoveEmit > 35 && movedPayload.length > 0) {
        this.lastMoveEmit = now;
        this.cb.onPiecesMove?.(movedPayload);
      }
    }

    _onPointerUp(e) {
      this._cancelLongPress();

      // Clean up quick click without move
      if (this.pendingPieceId !== null && !this.isDragging) {
        this.pendingPieceId = null;
        this.activePointerId = null;
        this.dragIds = [];
        return;
      }

      if (!this.isDragging) return;
      this.pendingPieceId = null;
      this.activePointerId = null;
      this.canvas.classList.remove('is-dragging');

      const draggedPieces = this.dragIds
        .map((id) => this.pieces.find((p) => p.id === id))
        .filter(Boolean);

      const overTray = this._isPointOverTray(e.clientX, e.clientY);
      let snappedCount = 0;
      let newLinks = 0;

      if (overTray) {
        for (const p of draggedPieces) {
          this._detachPiece(p.id);
          p.inTray = true;
          p.placedCorrectly = false;
          p.heldBy = null;
        }
        this.sound?.playDrop();
      } else {
        // 1) Check if ANY piece in the dragged group is near its TRUE home slot on the Fixed Grid!
        let homeShiftX = null;
        let homeShiftY = null;
        let bestHomeDist = HOME_SNAP_TOL;

        for (const p of draggedPieces) {
          const d = Math.hypot(p.x - p.col, p.y - p.row);
          if (d < bestHomeDist) {
            bestHomeDist = d;
            homeShiftX = p.col - p.x;
            homeShiftY = p.row - p.y;
          }
        }

        if (homeShiftX !== null) {
          // Snap ENTIRE dragged piece or interconnected cluster straight into the Fixed Grid!
          for (const p of draggedPieces) {
            p.x = p.x + homeShiftX;
            p.y = p.y + homeShiftY;
            if (Math.hypot(p.x - p.col, p.y - p.row) < 0.05) {
              p.x = p.col;
              p.y = p.row;
              p.placedCorrectly = true;
              snappedCount++;
              const sp = this._gridToScreen(p.x + 0.5, p.y + 0.5);
              this.ripples.push({ x: sp.sx, y: sp.sy, color: '#2f6f4e', startTime: performance.now(), maxR: Math.max(this.gridRect.cellW, this.gridRect.cellH) * 0.75 });
              this._spawnSnapSparkles(sp.sx, sp.sy, '#d69833', 8);
            }
          }
        } else {
          // 2) Otherwise, check if the dragged piece/cluster should magnetically connect to an adjacent neighbor!
          let bestNeighborShift = null;
          let bestNDist = NEIGHBOR_SNAP_TOL;
          const dragSet = new Set(this.dragIds);

          for (const p of draggedPieces) {
            for (const other of this.pieces) {
              if (other.inTray || dragSet.has(other.id)) continue;
              const isOrthogonal = Math.abs(other.col - p.col) + Math.abs(other.row - p.row) === 1;
              if (!isOrthogonal) continue;
              const targetX = other.x + (p.col - other.col);
              const targetY = other.y + (p.row - other.row);
              const d = Math.hypot(p.x - targetX, p.y - targetY);
              if (d < bestNDist) {
                bestNDist = d;
                bestNeighborShift = { dx: targetX - p.x, dy: targetY - p.y };
              }
            }
          }

          if (bestNeighborShift) {
            for (const p of draggedPieces) {
              p.x += bestNeighborShift.dx;
              p.y += bestNeighborShift.dy;
              if (Math.hypot(p.x - p.col, p.y - p.row) < 0.06) {
                p.x = p.col;
                p.y = p.row;
                p.placedCorrectly = true;
                snappedCount++;
              }
            }
          } else if (draggedPieces.length === 1) {
            // 3) Single piece dropped inside the Fixed Grid neatly seats into the nearest unoccupied fixed grid cell!
            const p = draggedPieces[0];
            const nearCol = Math.round(p.x);
            const nearRow = Math.round(p.y);
            if (
              nearCol >= 0 && nearCol < this.cols &&
              nearRow >= 0 && nearRow < this.rows &&
              Math.hypot(p.x - nearCol, p.y - nearRow) < GRID_SLOT_SNAP_TOL
            ) {
              const occupied = this.pieces.some(
                (o) => !o.inTray && o.id !== p.id && Math.abs(o.x - nearCol) < 0.2 && Math.abs(o.y - nearRow) < 0.2
              );
              if (!occupied) {
                p.x = nearCol;
                p.y = nearRow;
                if (nearCol === p.col && nearRow === p.row) {
                  p.placedCorrectly = true;
                  snappedCount++;
                }
              }
            }
          }

          // Clamp gently inside visible board bounds so pieces can never get lost off-screen!
          for (const p of draggedPieces) {
            const minX = -this.gridRect.x / this.gridRect.cellW + 0.08;
            const maxX = (this.viewW - this.gridRect.x) / this.gridRect.cellW - 1.08;
            const minY = -this.gridRect.y / this.gridRect.cellH + 0.08;
            const maxY = (this.viewH - this.gridRect.y) / this.gridRect.cellH - 1.08;
            if (draggedPieces.length === 1) {
              p.x = Math.max(minX, Math.min(maxX, p.x));
              p.y = Math.max(minY, Math.min(maxY, p.y));
            }
          }
        }

        // 4) Recompute all valid orthogonal interconnections touching the dropped pieces!
        newLinks = this._relinkPieces(draggedPieces);
        for (const p of draggedPieces) p.heldBy = null;

        this.moves += 1;
        if (snappedCount > 0) {
          this.sound?.playSnap();
        } else if (newLinks > 0) {
          this.sound?.playLink();
        } else {
          this.sound?.playDrop();
        }
      }

      const dropPayload = draggedPieces.map((p) => ({
        id: p.id,
        x: Number(p.x.toFixed(4)),
        y: Number(p.y.toFixed(4)),
        inTray: p.inTray,
        placedCorrectly: p.placedCorrectly
      }));

      this.isDragging = false;
      this.dragStartedFromTray = false;
      this.dragIds = [];
      this.dragOffsetPieces.clear();

      this.renderTray();
      this._emitProgress();

      this.cb.onPiecesDrop?.({
        pieces: dropPayload,
        connections: Array.from(this.connections),
        incrementMove: !overTray,
        snappedCount,
        newLinks
      });

      if (!this.completed && this.pieces.every((p) => p.placedCorrectly)) {
        this.celebrateCompletion();
        this.cb.onComplete?.({ moves: this.moves });
      }
    }

    _relinkPieces(movedPieces) {
      let added = 0;
      const now = performance.now();
      for (const p of movedPieces) {
        if (p.inTray) continue;
        for (const other of this.pieces) {
          if (other.inTray || other.id === p.id) continue;
          const isOrthogonal = Math.abs(other.col - p.col) + Math.abs(other.row - p.row) === 1;
          if (!isOrthogonal) continue;
          const expectedDx = other.col - p.col;
          const expectedDy = other.row - p.row;
          const aligned = Math.hypot((other.x - p.x) - expectedDx, (other.y - p.y) - expectedDy) < 0.08;
          if (aligned) {
            const key = connKey(p.id, other.id);
            if (!this.connections.has(key)) {
              this.connections.add(key);
              added++;
              const mx = (p.x + 0.5 + other.x + 0.5) / 2;
              const my = (p.y + 0.5 + other.y + 0.5) / 2;
              const sp = this._gridToScreen(mx, my);
              this._spawnSnapSparkles(sp.sx, sp.sy, '#d69833', 6);
              this.ripples.push({ x: sp.sx, y: sp.sy, color: '#b87a1e', startTime: now, maxR: Math.min(this.gridRect.cellW, this.gridRect.cellH) * 0.5 });
            }
          }
        }
      }
      return added;
    }

    _spawnSnapSparkles(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const spd = 1.2 + Math.random() * 2.5;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          size: 3 + Math.random() * 3,
          rot: 0,
          vrot: 0.1,
          color,
          alpha: 1,
          life: 0.45 + Math.random() * 0.2,
          age: 0
        });
      }
    }

    _emitProgress() {
      const placed = this.pieces.filter((p) => p.placedCorrectly).length;
      const total = this.pieces.length;
      const inTray = this.pieces.filter((p) => p.inTray).length;
      this.cb.onProgress?.({ placed, total, inTray, moves: this.moves, connections: this.connections.size });
    }

    // ---------- Piece Tray Rendering ----------
    renderTray() {
      const trayPieces = this.pieces
        .filter((p) => p.inTray)
        .filter((p) => {
          if (this.trayFilter === 'edges') return this._isEdgePiece(p);
          if (this.trayFilter === 'inner') return !this._isEdgePiece(p);
          return true;
        })
        .sort((a, b) => a.trayOrder - b.trayOrder);

      this.trayEl.innerHTML = '';
      if (trayPieces.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'tray-empty';
        empty.textContent = this.pieces.every((p) => !p.inTray)
          ? 'All pieces are on the board!'
          : 'No matching pieces in tray.';
        this.trayEl.appendChild(empty);
        return;
      }

      const frag = document.createDocumentFragment();
      for (const piece of trayPieces) {
        const item = document.createElement('div');
        item.className = `tray-piece${this._isEdgePiece(piece) ? ' is-edge-tag' : ''}`;
        item.dataset.pieceId = String(piece.id);
        item.title = this._isEdgePiece(piece) ? 'Edge piece — drag onto the fixed grid' : 'Drag onto the fixed grid';

        const mini = document.createElement('canvas');
        const size = 96;
        mini.width = size * 2;
        mini.height = size * 2;
        this._drawTrayPieceThumbnail(mini, piece);
        item.appendChild(mini);

        item.addEventListener('pointerdown', (e) => {
          if (e.button !== undefined && e.button !== 0) return;
          if (this.completed) return;
          e.preventDefault();
          const rect = this.canvas.getBoundingClientRect();
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          const { gx, gy } = this._screenToGrid(sx, sy);
          piece.x = gx - 0.5;
          piece.y = gy - 0.5;
          piece.inTray = false;
          this.activePointerId = e.pointerId;
          this.sound?.playPickup();
          this._startDragWithIds([piece.id], e.clientX, e.clientY, true);
        });

        frag.appendChild(item);
      }
      this.trayEl.appendChild(frag);
    }

    _drawTrayPieceThumbnail(canvas, piece) {
      const ctx = canvas.getContext('2d');
      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      if (!this.imageReady || !this.image) return;

      const pad = 34;
      const pw = W - pad * 2;
      const ph = H - pad * 2;
      const edges = this.pieceEdges.get(piece.id);
      const path = buildPiecePath(pw, ph, edges);

      ctx.save();
      ctx.translate(pad, pad);
      ctx.shadowColor = 'rgba(43, 33, 26, 0.25)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 5;
      ctx.fillStyle = '#ddd3c0';
      ctx.fill(path);
      ctx.restore();

      ctx.save();
      ctx.translate(pad, pad);
      ctx.clip(path);
      const srcCellW = this.image.naturalWidth / this.cols;
      const srcCellH = this.image.naturalHeight / this.rows;
      const bleedX = srcCellW * 0.28;
      const bleedY = srcCellH * 0.28;
      const dstBleedX = pw * 0.28;
      const dstBleedY = ph * 0.28;
      ctx.drawImage(
        this.image,
        piece.col * srcCellW - bleedX,
        piece.row * srcCellH - bleedY,
        srcCellW + bleedX * 2,
        srcCellH + bleedY * 2,
        -dstBleedX,
        -dstBleedY,
        pw + dstBleedX * 2,
        ph + dstBleedY * 2
      );
      ctx.restore();

      ctx.save();
      ctx.translate(pad, pad);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 2.5;
      ctx.stroke(path);
      ctx.strokeStyle = 'rgba(43,33,26,0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke(path);
      ctx.restore();
    }

    // ---------- Main Render Loop ----------
    _startLoop() {
      const tick = (ts) => {
        this._render(ts);
        this._rafId = requestAnimationFrame(tick);
      };
      this._rafId = requestAnimationFrame(tick);
    }

    _render(now) {
      const ctx = this.ctx;
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.viewW, this.viewH);

      this._ensurePathCache();
      this._drawFixedGridBoard(ctx, now);
      this._drawSnapPreview(ctx);

      // Sort pieces so seated are bottom, loose middle, dragged top
      const visible = this.pieces.filter((p) => !p.inTray);
      const dragSet = new Set(this.dragIds);
      visible.sort((a, b) => {
        const az = dragSet.has(a.id) ? 3 : a.placedCorrectly ? 0 : 1;
        const bz = dragSet.has(b.id) ? 3 : b.placedCorrectly ? 0 : 1;
        if (az !== bz) return az - bz;
        return a.id - b.id;
      });

      const hoverCluster = this.hoverPieceId !== null && !this.isDragging
        ? new Set(this.getConnectedCluster(this.hoverPieceId))
        : null;

      for (const piece of visible) {
        const isDragged = dragSet.has(piece.id);
        const isPulsing = this.groupPulse && now - this.groupPulse.startTime < 900 && this.groupPulse.ids.has(piece.id);
        const isHoverCluster = hoverCluster && hoverCluster.size > 1 && hoverCluster.has(piece.id);
        const remoteColor = piece.heldBy && piece.heldBy !== this.cb.getLocalPlayerId?.()
          ? this.remoteColors.get(piece.heldBy) || '#c15b3e'
          : null;
        this._drawPiece(ctx, piece, { isDragged, isPulsing, isHoverCluster, remoteColor });
      }

      // Hint highlight on target slot
      if (this.hintHighlight) {
        const age = now - this.hintHighlight.startTime;
        if (age > 3600) {
          this.hintHighlight = null;
        } else {
          const pulse = 0.55 + 0.45 * Math.sin(age * 0.008);
          const sp = this._gridToScreen(this.hintHighlight.col, this.hintHighlight.row);
          ctx.save();
          ctx.strokeStyle = `rgba(184, 122, 30, ${pulse.toFixed(2)})`;
          ctx.fillStyle = `rgba(214, 152, 51, ${(pulse * 0.22).toFixed(2)})`;
          ctx.lineWidth = 3.5;
          ctx.strokeRect(sp.sx + 2, sp.sy + 2, this.gridRect.cellW - 4, this.gridRect.cellH - 4);
          ctx.fillRect(sp.sx + 2, sp.sy + 2, this.gridRect.cellW - 4, this.gridRect.cellH - 4);
          ctx.restore();
        }
      }

      // Ripples
      for (let i = this.ripples.length - 1; i >= 0; i--) {
        const r = this.ripples[i];
        const age = (now - r.startTime) / 480;
        if (age >= 1) {
          this.ripples.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.maxR * (0.25 + age * 0.85), 0, Math.PI * 2);
        ctx.strokeStyle = r.color;
        ctx.globalAlpha = (1 - age) * 0.55;
        ctx.lineWidth = 3 * (1 - age);
        ctx.stroke();
        ctx.restore();
      }

      // Particles / Confetti
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.age += 1 / 60;
        if (pt.age >= pt.life) {
          this.particles.splice(i, 1);
          continue;
        }
        pt.x += pt.vx;
        pt.y += pt.vy;
        if (pt.life > 1) pt.vy += 0.14; // gravity for victory confetti
        pt.rot += pt.vrot;
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.rot);
        ctx.globalAlpha = Math.max(0, 1 - pt.age / pt.life);
        ctx.fillStyle = pt.color;
        ctx.fillRect(-pt.size / 2, -pt.size / 2, pt.size, pt.size * (pt.life > 1 ? 0.65 : 1));
        ctx.restore();
      }

      // Long-press radial fill ring indicator!
      if (this.longPressOrigin && !this.isDragging) {
        const elapsed = now - this.longPressOrigin.startTime;
        const progress = Math.min(1, elapsed / LONG_PRESS_MS);
        const { x, y, cluster } = this.longPressOrigin;
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, 28, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(43, 33, 26, 0.16)';
        ctx.lineWidth = 4;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(x, y, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
        ctx.strokeStyle = '#b87a1e';
        ctx.lineWidth = 4.5;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
        const label = `Hold · ${cluster.length} pcs`;
        const tw = ctx.measureText(label).width + 14;
        ctx.fillStyle = '#2b211a';
        ctx.beginPath();
        ctx.roundRect(x - tw / 2, y - 54, tw, 22, 11);
        ctx.fill();
        ctx.fillStyle = '#faf6ee';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y - 43);
        ctx.restore();
      }

      // Badge when dragging an interconnected group
      if (this.isDragging && this.dragIds.length > 1) {
        const anchor = this.pieces.find((p) => p.id === this.dragIds[0]);
        if (anchor) {
          const sp = this._gridToScreen(anchor.x + 0.5, anchor.y);
          ctx.save();
          ctx.font = '700 11px "JetBrains Mono", monospace';
          const text = `${this.dragIds.length} LINKED`;
          const bw = ctx.measureText(text).width + 14;
          ctx.fillStyle = '#b87a1e';
          ctx.beginPath();
          ctx.roundRect(sp.sx - bw / 2, sp.sy - 28, bw, 20, 10);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, sp.sx, sp.sy - 18);
          ctx.restore();
        }
      }

      ctx.restore();
    }

    _drawFixedGridBoard(ctx) {
      const { x, y, w, h, cellW, cellH } = this.gridRect;

      // Outer wooden table frame shadow
      ctx.save();
      ctx.shadowColor = 'rgba(43, 33, 26, 0.14)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = '#dfd4c1';
      ctx.beginPath();
      ctx.roundRect(x - 10, y - 10, w + 20, h + 20, 14);
      ctx.fill();
      ctx.restore();

      // Recessed felt interior
      ctx.save();
      ctx.fillStyle = '#eae1d1';
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 4);
      ctx.fill();

      // Frame border stroke
      ctx.strokeStyle = 'rgba(72, 54, 40, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Clip inside fixed grid for ghost image & grid cells
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();

      if (this.imageReady && this.image && this.ghostMode > 0) {
        ctx.save();
        ctx.globalAlpha = this.ghostMode === 1 ? 0.16 : 0.34;
        ctx.drawImage(this.image, x, y, w, h);
        ctx.restore();
      }

      // Subtle checkerboard cell tint for effortless spatial clarity
      ctx.fillStyle = 'rgba(91, 74, 58, 0.032)';
      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) {
          if ((r + c) % 2 === 1) {
            ctx.fillRect(x + c * cellW, y + r * cellH, cellW, cellH);
          }
        }
      }

      // Crisp fixed grid lines
      ctx.strokeStyle = 'rgba(72, 54, 40, 0.22)';
      ctx.lineWidth = 1;
      for (let c = 1; c < this.cols; c++) {
        const lx = Math.round(x + c * cellW) + 0.5;
        ctx.beginPath();
        ctx.moveTo(lx, y);
        ctx.lineTo(lx, y + h);
        ctx.stroke();
      }
      for (let r = 1; r < this.rows; r++) {
        const ly = Math.round(y + r * cellH) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, ly);
        ctx.lineTo(x + w, ly);
        ctx.stroke();
      }

      ctx.restore();
    }

    _drawSnapPreview(ctx) {
      if (!this.isDragging || this.dragIds.length === 0) return;
      const dragged = this.dragIds.map((id) => this.pieces.find((p) => p.id === id)).filter(Boolean);
      let snapHome = false;
      for (const p of dragged) {
        if (Math.hypot(p.x - p.col, p.y - p.row) < HOME_SNAP_TOL) {
          snapHome = true;
          break;
        }
      }
      if (!snapHome) return;

      ctx.save();
      for (const p of dragged) {
        const sp = this._gridToScreen(p.col, p.row);
        const path = this.pathCache.get(p.id);
        if (!path) continue;
        ctx.save();
        ctx.translate(sp.sx, sp.sy);
        ctx.fillStyle = 'rgba(47, 111, 78, 0.16)';
        ctx.strokeStyle = 'rgba(47, 111, 78, 0.72)';
        ctx.lineWidth = 2.2;
        ctx.fill(path);
        ctx.stroke(path);
        ctx.restore();
      }
      ctx.restore();
    }

    _drawPiece(ctx, piece, { isDragged, isPulsing, isHoverCluster, remoteColor }) {
      const path = this.pathCache.get(piece.id);
      if (!path) return;
      const { sx, sy } = this._gridToScreen(piece.x, piece.y);
      const { cellW, cellH } = this.gridRect;

      // Elevation shadow (suppress heavy shadow when seated cleanly on the completed board!)
      if (!piece.placedCorrectly || isDragged) {
        ctx.save();
        ctx.translate(sx, sy);
        if (isDragged) {
          ctx.shadowColor = 'rgba(43, 33, 26, 0.36)';
          ctx.shadowBlur = 18;
          ctx.shadowOffsetY = 9;
        } else {
          ctx.shadowColor = 'rgba(43, 33, 26, 0.2)';
          ctx.shadowBlur = 6;
          ctx.shadowOffsetY = 2.5;
        }
        ctx.fillStyle = '#d7ccb8';
        ctx.fill(path);
        ctx.restore();
      }

      // Artwork texture clipped to true jigsaw silhouette
      ctx.save();
      ctx.translate(sx, sy);
      ctx.clip(path);

      if (this.imageReady && this.image) {
        const srcCellW = this.image.naturalWidth / this.cols;
        const srcCellH = this.image.naturalHeight / this.rows;
        const bleedX = srcCellW * 0.28;
        const bleedY = srcCellH * 0.28;
        const dstBleedX = cellW * 0.28;
        const dstBleedY = cellH * 0.28;
        ctx.drawImage(
          this.image,
          piece.col * srcCellW - bleedX,
          piece.row * srcCellH - bleedY,
          srcCellW + bleedX * 2,
          srcCellH + bleedY * 2,
          -dstBleedX,
          -dstBleedY,
          cellW + dstBleedX * 2,
          cellH + dstBleedY * 2
        );
      } else {
        ctx.fillStyle = '#cfc3ad';
        ctx.fillRect(-cellW * 0.3, -cellH * 0.3, cellW * 1.6, cellH * 1.6);
      }
      ctx.restore();

      // Tactile bevel & status rim
      ctx.save();
      ctx.translate(sx, sy);
      if (remoteColor) {
        ctx.strokeStyle = remoteColor;
        ctx.lineWidth = 3;
        ctx.stroke(path);
      } else if (isDragged && this.dragIds.length > 1) {
        ctx.strokeStyle = '#d69833';
        ctx.lineWidth = 2.8;
        ctx.stroke(path);
      } else if (isPulsing) {
        ctx.strokeStyle = '#f2be54';
        ctx.lineWidth = 3.5;
        ctx.stroke(path);
      } else if (isHoverCluster) {
        ctx.strokeStyle = 'rgba(214, 152, 51, 0.85)';
        ctx.lineWidth = 2.2;
        ctx.stroke(path);
      } else if (piece.placedCorrectly) {
        ctx.strokeStyle = this.completed ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.28)';
        ctx.lineWidth = 0.9;
        ctx.stroke(path);
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,0.52)';
        ctx.lineWidth = 1.4;
        ctx.stroke(path);
        ctx.strokeStyle = 'rgba(43,33,26,0.22)';
        ctx.lineWidth = 0.8;
        ctx.stroke(path);
      }
      ctx.restore();
    }
  }

  window.JigsawEngine = JigsawEngine;
})();
