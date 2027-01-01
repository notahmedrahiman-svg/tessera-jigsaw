'use strict';

require('dotenv').config();

const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const { generateRandomPuzzleWithGemini } = require('./lib/gemini');
const { generateProceduralPuzzleSvg } = require('./lib/procedural-art');

const PORT = Number(process.env.PORT) || 3000;
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE = 'tessera_session';
const IS_PROD = process.env.NODE_ENV === 'production';

const DATA_DIR = path.join(__dirname, 'data');
const GENERATED_DIR = path.join(DATA_DIR, 'generated');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

fs.mkdirSync(GENERATED_DIR, { recursive: true });

const CURATED_PUZZLES = [
  {
    id: 'amalfi-coast',
    title: 'Amalfi Coast',
    theme: 'Coastal Village',
    imageUrl: '/assets/puzzles/amalfi-coast.jpg',
    source: 'curated',
    aspect: 4 / 3,
    createdAt: '2027-01-01T00:00:00.000Z'
  },
  {
    id: 'kyoto-autumn',
    title: 'Kyoto Autumn',
    theme: 'Temple Garden',
    imageUrl: '/assets/puzzles/kyoto-autumn.jpg',
    source: 'curated',
    aspect: 4 / 3,
    createdAt: '2027-01-01T00:00:00.000Z'
  },
  {
    id: 'alpine-balloons',
    title: 'Alpine Balloons',
    theme: 'Mountain Valley',
    imageUrl: '/assets/puzzles/alpine-balloons.jpg',
    source: 'curated',
    aspect: 4 / 3,
    createdAt: '2027-01-01T00:00:00.000Z'
  },
  {
    id: 'botanical-conservatory',
    title: 'Glass Conservatory',
    theme: 'Botanical',
    imageUrl: '/assets/puzzles/botanical-conservatory.jpg',
    source: 'curated',
    aspect: 4 / 3,
    createdAt: '2027-01-01T00:00:00.000Z'
  },
  {
    id: 'coral-lighthouse',
    title: 'Harbor Lighthouse',
    theme: 'Sunset Coast',
    imageUrl: '/assets/puzzles/coral-lighthouse.jpg',
    source: 'curated',
    aspect: 4 / 3,
    createdAt: '2027-01-01T00:00:00.000Z'
  }
];

const SEED_LEADERBOARD = [
  {
    id: 'seed-1',
    userName: 'Aria Chen',
    userAvatar: '',
    userColor: '#C15B3E',
    provider: 'google',
    puzzleId: 'amalfi-coast',
    puzzleTitle: 'Amalfi Coast',
    gridCols: 3,
    gridRows: 3,
    gridKey: '3x3',
    timeMs: 31400,
    moves: 11,
    mode: 'solo',
    playerCount: 1,
    isSeed: true,
    createdAt: '2026-12-28T14:20:00.000Z'
  },
  {
    id: 'seed-2',
    userName: 'Priya Nair',
    userAvatar: '',
    userColor: '#3E7B5A',
    provider: 'google',
    puzzleId: 'kyoto-autumn',
    puzzleTitle: 'Kyoto Autumn',
    gridCols: 4,
    gridRows: 4,
    gridKey: '4x4',
    timeMs: 68200,
    moves: 21,
    mode: 'solo',
    playerCount: 1,
    isSeed: true,
    createdAt: '2026-12-29T09:15:00.000Z'
  },
  {
    id: 'seed-3',
    userName: 'Mateo & Hana',
    userAvatar: '',
    userColor: '#2E6F9E',
    provider: 'github',
    puzzleId: 'alpine-balloons',
    puzzleTitle: 'Alpine Balloons',
    gridCols: 4,
    gridRows: 4,
    gridKey: '4x4',
    timeMs: 54900,
    moves: 19,
    mode: 'multi',
    playerCount: 2,
    isSeed: true,
    createdAt: '2026-12-30T18:40:00.000Z'
  },
  {
    id: 'seed-4',
    userName: 'Liam O\'Connor',
    userAvatar: '',
    userColor: '#C98A2E',
    provider: 'google',
    puzzleId: 'botanical-conservatory',
    puzzleTitle: 'Glass Conservatory',
    gridCols: 5,
    gridRows: 5,
    gridKey: '5x5',
    timeMs: 148600,
    moves: 36,
    mode: 'solo',
    playerCount: 1,
    isSeed: true,
    createdAt: '2026-12-30T21:10:00.000Z'
  },
  {
    id: 'seed-5',
    userName: 'Studio Trio',
    userAvatar: '',
    userColor: '#6B5B95',
    provider: 'demo',
    puzzleId: 'coral-lighthouse',
    puzzleTitle: 'Harbor Lighthouse',
    gridCols: 6,
    gridRows: 6,
    gridKey: '6x6',
    timeMs: 212000,
    moves: 54,
    mode: 'multi',
    playerCount: 3,
    isSeed: true,
    createdAt: '2026-12-31T16:05:00.000Z'
  }
];

const PLAYER_COLORS = ['#C15B3E', '#2E6F9E', '#3E7B5A', '#C98A2E', '#8C4A74', '#2A7B76', '#B05D2A', '#4B5FA3'];

function loadStore() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      return {
        customPuzzles: Array.isArray(parsed.customPuzzles) ? parsed.customPuzzles : [],
        leaderboard: Array.isArray(parsed.leaderboard) && parsed.leaderboard.length > 0 ? parsed.leaderboard : [...SEED_LEADERBOARD]
      };
    }
  } catch (err) {
    console.warn('Could not read store.json, starting fresh:', err.message);
  }
  return {
    customPuzzles: [],
    leaderboard: [...SEED_LEADERBOARD]
  };
}

const store = loadStore();

function saveStore() {
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, STORE_PATH);
}

// ---------- Signed Session Cookies ----------
function parseCookies(cookieHeader = '') {
  const out = {};
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  });
  return out;
}

function signSession(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySession(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function setSessionCookie(res, user) {
  const payload = {
    id: user.id,
    name: user.name,
    email: user.email || '',
    avatar: user.avatar || '',
    color: user.color || PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)],
    provider: user.provider || 'demo',
    exp: Date.now() + 1000 * 60 * 60 * 24 * 14 // 14 days
  };
  const token = signSession(payload);
  const flags = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${60 * 60 * 24 * 14}`
  ];
  if (IS_PROD && BASE_URL.startsWith('https://')) {
    flags.push('Secure');
  }
  res.setHeader('Set-Cookie', flags.join('; '));
  return payload;
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function getSessionFromReq(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  return verifySession(cookies[SESSION_COOKIE]);
}

function getProvidersConfig() {
  return {
    google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    gemini: Boolean(process.env.GEMINI_API_KEY),
    demo: true
  };
}

const oauthStates = new Map();
function createOAuthState(provider) {
  const state = crypto.randomBytes(18).toString('base64url');
  oauthStates.set(state, { provider, createdAt: Date.now() });
  return state;
}
function consumeOAuthState(state, provider) {
  const entry = oauthStates.get(state);
  oauthStates.delete(state);
  if (!entry || entry.provider !== provider) return false;
  return Date.now() - entry.createdAt < 10 * 60 * 1000;
}

function pickColorForId(str = '') {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return PLAYER_COLORS[Math.abs(hash) % PLAYER_COLORS.length];
}

function getAllPuzzles() {
  return [...store.customPuzzles, ...CURATED_PUZZLES];
}

function findPuzzleById(id) {
  return getAllPuzzles().find((p) => p.id === id) || CURATED_PUZZLES[0];
}

// ---------- Express Setup ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '8mb' }));
app.use('/generated', express.static(GENERATED_DIR, { maxAge: '7d' }));
app.use('/assets', express.static(path.join(__dirname, 'public', 'assets'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, providers: getProvidersConfig(), uptime: Math.round(process.uptime()) });
});

app.get('/api/auth/me', (req, res) => {
  const user = getSessionFromReq(req);
  res.json({ user: user || null, providers: getProvidersConfig() });
});

app.get('/api/auth/providers', (_req, res) => {
  res.json(getProvidersConfig());
});

// Demo SSO sign-in (works immediately out of the box without OAuth keys)
app.post('/api/auth/demo', (req, res) => {
  const rawName = String(req.body?.name || '').trim().slice(0, 32);
  const rawEmail = String(req.body?.email || '').trim().slice(0, 80);
  if (!rawName) {
    return res.status(400).json({ error: 'Display name is required.' });
  }
  const id = `demo_${crypto.createHash('sha1').update((rawEmail || rawName).toLowerCase()).digest('hex').slice(0, 12)}`;
  const user = setSessionCookie(res, {
    id,
    name: rawName,
    email: rawEmail || `${rawName.toLowerCase().replace(/[^a-z0-9]/g, '.')}@tessera.local`,
    avatar: '',
    color: pickColorForId(id),
    provider: 'demo'
  });
  res.json({ user });
});

// Google OAuth 2.0 SSO
app.get('/api/auth/google', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.redirect('/?authError=google_not_configured');
  }
  const origin = `${req.protocol}://${req.get('host')}`;
  const redirectUri = `${process.env.BASE_URL ? BASE_URL : origin}/api/auth/google/callback`;
  const state = createOAuthState('google');
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account'
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

app.get('/api/auth/google/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code || !consumeOAuthState(String(state || ''), 'google')) {
      return res.redirect('/?authError=invalid_state');
    }
    const origin = `${req.protocol}://${req.get('host')}`;
    const redirectUri = `${process.env.BASE_URL ? BASE_URL : origin}/api/auth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(code),
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      })
    });
    if (!tokenRes.ok) throw new Error('Token exchange failed');
    const tokens = await tokenRes.json();
    const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` }
    });
    if (!profileRes.ok) throw new Error('Profile fetch failed');
    const profile = await profileRes.json();
    const id = `google_${profile.sub}`;
    setSessionCookie(res, {
      id,
      name: String(profile.name || profile.given_name || 'Player').slice(0, 32),
      email: String(profile.email || ''),
      avatar: String(profile.picture || ''),
      color: pickColorForId(id),
      provider: 'google'
    });
    res.redirect('/?auth=success');
  } catch (err) {
    console.error('Google OAuth callback error:', err.message);
    res.redirect('/?authError=google_failed');
  }
});

// GitHub OAuth 2.0 SSO
app.get('/api/auth/github', (req, res) => {
  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.redirect('/?authError=github_not_configured');
  }
  const origin = `${req.protocol}://${req.get('host')}`;
  const redirectUri = `${process.env.BASE_URL ? BASE_URL : origin}/api/auth/github/callback`;
  const state = createOAuthState('github');
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'read:user user:email',
    state
  });
  res.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`);
});

app.get('/api/auth/github/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code || !consumeOAuthState(String(state || ''), 'github')) {
      return res.redirect('/?authError=invalid_state');
    }
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code: String(code)
      })
    });
    const tokens = await tokenRes.json();
    if (!tokens.access_token) throw new Error('Missing GitHub access token');
    const profileRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Tessera-Jigsaw'
      }
    });
    if (!profileRes.ok) throw new Error('GitHub user fetch failed');
    const profile = await profileRes.json();
    const id = `github_${profile.id}`;
    setSessionCookie(res, {
      id,
      name: String(profile.name || profile.login || 'Player').slice(0, 32),
      email: String(profile.email || ''),
      avatar: String(profile.avatar_url || ''),
      color: pickColorForId(id),
      provider: 'github'
    });
    res.redirect('/?auth=success');
  } catch (err) {
    console.error('GitHub OAuth callback error:', err.message);
    res.redirect('/?authError=github_failed');
  }
});

app.post('/api/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

// ---------- Puzzles API ----------
app.get('/api/puzzles', (_req, res) => {
  res.json({
    puzzles: getAllPuzzles(),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY)
  });
});

app.post('/api/generate-puzzle', async (req, res) => {
  const theme = String(req.body?.theme || '').trim().slice(0, 80);
  const customPrompt = String(req.body?.prompt || '').trim().slice(0, 260);
  const forceProcedural = Boolean(req.body?.forceProcedural);
  const apiKey = process.env.GEMINI_API_KEY;

  try {
    if (apiKey && !forceProcedural) {
      const result = await generateRandomPuzzleWithGemini(apiKey, { theme, customPrompt });
      const ext = result.mimeType.includes('jpeg') ? 'jpg' : result.mimeType.includes('webp') ? 'webp' : 'png';
      const id = `gem_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const filename = `${id}.${ext}`;
      fs.writeFileSync(path.join(GENERATED_DIR, filename), result.buffer);

      const puzzle = {
        id,
        title: result.title,
        theme: result.theme,
        prompt: result.prompt,
        imageUrl: `/generated/${filename}`,
        source: 'gemini',
        model: result.model,
        aspect: 4 / 3,
        createdAt: new Date().toISOString()
      };
      store.customPuzzles.unshift(puzzle);
      store.customPuzzles = store.customPuzzles.slice(0, 30);
      saveStore();
      return res.json({ puzzle, source: 'gemini' });
    }

    // Fallback: rich procedural SVG scene saved locally so multiplayer rooms share the exact same puzzle!
    const art = generateProceduralPuzzleSvg(customPrompt || theme);
    const id = `art_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const filename = `${id}.svg`;
    fs.writeFileSync(path.join(GENERATED_DIR, filename), art.svg, 'utf8');

    const puzzle = {
      id,
      title: art.title,
      theme: art.theme,
      prompt: customPrompt || theme || 'Random studio artwork',
      imageUrl: `/generated/${filename}`,
      source: 'procedural',
      aspect: 4 / 3,
      createdAt: new Date().toISOString()
    };
    store.customPuzzles.unshift(puzzle);
    store.customPuzzles = store.customPuzzles.slice(0, 30);
    saveStore();

    return res.json({
      puzzle,
      source: 'procedural',
      notice: apiKey
        ? 'Generated instant studio illustration.'
        : 'Generated studio artwork. Add GEMINI_API_KEY in server env to enable live Gemini AI painting generation.'
    });
  } catch (err) {
    console.error('Puzzle generation error:', err.message);
    // Graceful fallback so users are never stuck
    const art = generateProceduralPuzzleSvg(customPrompt || theme);
    const id = `art_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const filename = `${id}.svg`;
    fs.writeFileSync(path.join(GENERATED_DIR, filename), art.svg, 'utf8');

    const puzzle = {
      id,
      title: art.title,
      theme: art.theme,
      imageUrl: `/generated/${filename}`,
      source: 'procedural',
      aspect: 4 / 3,
      createdAt: new Date().toISOString()
    };
    store.customPuzzles.unshift(puzzle);
    store.customPuzzles = store.customPuzzles.slice(0, 30);
    saveStore();

    return res.json({
      puzzle,
      source: 'procedural',
      notice: `Gemini request failed (${err.message}). Created an instant studio artwork instead.`
    });
  }
});

app.post('/api/puzzles/upload', (req, res) => {
  const dataUrl = String(req.body?.dataUrl || '');
  const rawTitle = String(req.body?.title || 'Custom Photo').trim().slice(0, 40);
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
  if (!match) {
    return res.status(400).json({ error: 'Please upload a valid PNG, JPEG, or WebP image.' });
  }
  const mime = match[1].toLowerCase();
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) {
    return res.status(400).json({ error: 'Image must be 5 MB or smaller.' });
  }
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  const id = `upl_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const filename = `${id}.${ext}`;
  fs.writeFileSync(path.join(GENERATED_DIR, filename), buf);

  const puzzle = {
    id,
    title: rawTitle || 'Custom Photo',
    theme: 'Uploaded',
    imageUrl: `/generated/${filename}`,
    source: 'upload',
    aspect: Number(req.body?.aspect) || 4 / 3,
    createdAt: new Date().toISOString()
  };
  store.customPuzzles.unshift(puzzle);
  store.customPuzzles = store.customPuzzles.slice(0, 30);
  saveStore();
  res.json({ puzzle });
});

// ---------- Leaderboard API ----------
app.get('/api/leaderboard', (req, res) => {
  const grid = String(req.query.grid || 'all');
  const mode = String(req.query.mode || 'all');
  const search = String(req.query.q || '').trim().toLowerCase();

  let entries = [...store.leaderboard];
  if (grid !== 'all') {
    entries = entries.filter((e) => e.gridKey === grid);
  }
  if (mode === 'solo' || mode === 'multi') {
    entries = entries.filter((e) => e.mode === mode);
  }
  if (search) {
    entries = entries.filter(
      (e) => e.userName.toLowerCase().includes(search) || e.puzzleTitle.toLowerCase().includes(search)
    );
  }
  entries.sort((a, b) => {
    const aArea = (a.gridCols || 4) * (a.gridRows || 4);
    const bArea = (b.gridCols || 4) * (b.gridRows || 4);
    if (grid === 'all' && aArea !== bArea) return bArea - aArea; // harder grids first on all view
    return a.timeMs - b.timeMs || a.moves - b.moves;
  });

  res.json({ entries: entries.slice(0, 50) });
});

function addLeaderboardEntry(entry) {
  store.leaderboard.push(entry);
  store.leaderboard.sort((a, b) => a.timeMs - b.timeMs);
  if (store.leaderboard.length > 250) {
    store.leaderboard = store.leaderboard.slice(0, 250);
  }
  saveStore();
  return entry;
}

app.post('/api/leaderboard', (req, res) => {
  const user = getSessionFromReq(req);
  const gridCols = Math.max(2, Math.min(10, Math.round(Number(req.body?.gridCols) || 4)));
  const gridRows = Math.max(2, Math.min(10, Math.round(Number(req.body?.gridRows) || gridCols)));
  const timeMs = Math.round(Number(req.body?.timeMs) || 0);
  const moves = Math.max(1, Math.round(Number(req.body?.moves) || 1));
  const puzzleId = String(req.body?.puzzleId || 'amalfi-coast');
  const puzzle = findPuzzleById(puzzleId);
  const userName = (user?.name || String(req.body?.userName || 'Guest Player')).trim().slice(0, 32) || 'Guest Player';

  if (timeMs < 1000 || timeMs > 24 * 60 * 60 * 1000) {
    return res.status(400).json({ error: 'Invalid completion time.' });
  }

  const entry = addLeaderboardEntry({
    id: `lb_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    userId: user?.id || null,
    userName,
    userAvatar: user?.avatar || '',
    userColor: user?.color || pickColorForId(userName),
    provider: user?.provider || 'guest',
    puzzleId: puzzle.id,
    puzzleTitle: puzzle.title,
    gridCols,
    gridRows,
    gridKey: `${gridCols}x${gridRows}`,
    timeMs,
    moves,
    mode: req.body?.mode === 'multi' ? 'multi' : 'solo',
    playerCount: Math.max(1, Math.min(16, Math.round(Number(req.body?.playerCount) || 1))),
    isSeed: false,
    createdAt: new Date().toISOString()
  });

  // Compute rank within the same gridKey
  const sameGrid = store.leaderboard
    .filter((e) => e.gridKey === entry.gridKey)
    .sort((a, b) => a.timeMs - b.timeMs || a.moves - b.moves);
  const rank = sameGrid.findIndex((e) => e.id === entry.id) + 1;

  res.json({ entry, rank });
});

// ---------- WebSocket Multiplayer Rooms ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const rooms = new Map();

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeRoomCode() {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
  }
  return rooms.has(code) ? makeRoomCode() : code;
}

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRoomState({ puzzleId, gridCols, gridRows, hostId }) {
  const puzzle = findPuzzleById(puzzleId);
  const cols = Math.max(2, Math.min(8, Math.round(Number(gridCols) || 4)));
  const rows = Math.max(2, Math.min(8, Math.round(Number(gridRows) || cols)));
  const seed = Math.floor(Math.random() * 1e9);
  const rand = seededRandom(seed);

  const pieces = [];
  const indices = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      indices.push({ col: c, row: r });
    }
  }
  // Fisher-Yates shuffle tray order
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  indices.forEach((slot, trayIndex) => {
    const id = slot.row * cols + slot.col;
    pieces.push({
      id,
      col: slot.col,
      row: slot.row,
      x: 0,
      y: 0,
      inTray: true,
      trayOrder: trayIndex,
      placedCorrectly: false,
      heldBy: null
    });
  });

  return {
    code: makeRoomCode(),
    hostId,
    puzzle,
    gridCols: cols,
    gridRows: rows,
    seed,
    pieces,
    connections: [], // array of "a:b" undirected edges between correctly adjacent interconnected pieces
    moves: 0,
    startedAt: Date.now(),
    completedAt: null,
    players: new Map(), // clientId -> { id, name, color, avatar, provider, ws, cursor }
    chat: [],
    lastActivity: Date.now()
  };
}

function serializePlayers(room) {
  return Array.from(room.players.values()).map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    avatar: p.avatar,
    provider: p.provider,
    isHost: p.id === room.hostId
  }));
}

function serializeRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    puzzle: room.puzzle,
    gridCols: room.gridCols,
    gridRows: room.gridRows,
    seed: room.seed,
    pieces: room.pieces,
    connections: room.connections,
    moves: room.moves,
    elapsedMs: (room.completedAt || Date.now()) - room.startedAt,
    completed: Boolean(room.completedAt),
    players: serializePlayers(room),
    chat: room.chat.slice(-25)
  };
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(room, payload, excludeId = null) {
  const raw = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (player.id !== excludeId && player.ws.readyState === 1) {
      player.ws.send(raw);
    }
  }
}

function releasePiecesHeldBy(room, playerId) {
  const released = [];
  for (const piece of room.pieces) {
    if (piece.heldBy === playerId) {
      piece.heldBy = null;
      released.push(piece.id);
    }
  }
  if (released.length > 0) {
    broadcast(room, { type: 'pieces_released', pieceIds: released });
  }
}

function removePlayerFromRoom(playerInfo) {
  if (!playerInfo.roomCode) return;
  const room = rooms.get(playerInfo.roomCode);
  if (!room) return;
  releasePiecesHeldBy(room, playerInfo.id);
  room.players.delete(playerInfo.id);
  if (room.hostId === playerInfo.id && room.players.size > 0) {
    room.hostId = room.players.keys().next().value;
  }
  broadcast(room, {
    type: 'player_left',
    playerId: playerInfo.id,
    hostId: room.hostId,
    players: serializePlayers(room)
  });
  playerInfo.roomCode = null;
  room.lastActivity = Date.now();
}

function checkRoomCompletion(room) {
  if (room.completedAt) return;
  const allCorrect = room.pieces.every((p) => p.placedCorrectly);
  if (!allCorrect) return;
  room.completedAt = Date.now();
  const timeMs = room.completedAt - room.startedAt;
  const playerNames = Array.from(room.players.values()).map((p) => p.name);
  const teamLabel = playerNames.length === 1
    ? playerNames[0]
    : playerNames.length === 2
      ? `${playerNames[0]} & ${playerNames[1]}`
      : `${playerNames[0]} + ${playerNames.length - 1}`;

  const entry = addLeaderboardEntry({
    id: `lb_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    userId: null,
    userName: teamLabel.slice(0, 32),
    userAvatar: '',
    userColor: pickColorForId(room.code),
    provider: 'multi',
    puzzleId: room.puzzle.id,
    puzzleTitle: room.puzzle.title,
    gridCols: room.gridCols,
    gridRows: room.gridRows,
    gridKey: `${room.gridCols}x${room.gridRows}`,
    timeMs,
    moves: Math.max(1, room.moves),
    mode: room.players.size > 1 ? 'multi' : 'solo',
    playerCount: room.players.size,
    isSeed: false,
    createdAt: new Date().toISOString()
  });

  broadcast(room, {
    type: 'room_completed',
    elapsedMs: timeMs,
    moves: room.moves,
    players: serializePlayers(room),
    leaderboardEntry: entry
  });
}

wss.on('connection', (ws, req) => {
  const session = getSessionFromReq(req);
  const clientId = `p_${crypto.randomBytes(6).toString('hex')}`;
  const info = {
    id: clientId,
    name: session?.name || `Guest ${Math.floor(100 + Math.random() * 899)}`,
    color: session?.color || pickColorForId(clientId),
    avatar: session?.avatar || '',
    provider: session?.provider || 'guest',
    ws,
    roomCode: null
  };

  sendJson(ws, {
    type: 'connected',
    playerId: info.id,
    name: info.name,
    color: info.color
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (msg.type === 'update_profile') {
      if (msg.name) info.name = String(msg.name).trim().slice(0, 32) || info.name;
      if (msg.color) info.color = String(msg.color);
      if (msg.avatar !== undefined) info.avatar = String(msg.avatar || '');
      if (info.roomCode && rooms.has(info.roomCode)) {
        const room = rooms.get(info.roomCode);
        const p = room.players.get(info.id);
        if (p) {
          p.name = info.name;
          p.color = info.color;
          p.avatar = info.avatar;
          broadcast(room, { type: 'players_updated', players: serializePlayers(room) });
        }
      }
      return;
    }

    if (msg.type === 'create_room') {
      removePlayerFromRoom(info);
      if (msg.name) info.name = String(msg.name).trim().slice(0, 32) || info.name;
      const room = createRoomState({
        puzzleId: msg.puzzleId,
        gridCols: msg.gridCols,
        gridRows: msg.gridRows,
        hostId: info.id
      });
      // Allow creating room with current solo pieces state so host keeps progress if desired
      if (Array.isArray(msg.initialPieces) && msg.initialPieces.length === room.pieces.length) {
        room.pieces = msg.initialPieces.map((p) => ({
          id: Number(p.id),
          col: Number(p.col),
          row: Number(p.row),
          x: Number(p.x) || 0,
          y: Number(p.y) || 0,
          inTray: Boolean(p.inTray),
          trayOrder: Number(p.trayOrder) || 0,
          placedCorrectly: Boolean(p.placedCorrectly),
          heldBy: null
        }));
        if (Array.isArray(msg.initialConnections)) {
          room.connections = msg.initialConnections.map(String);
        }
        if (Number(msg.initialSeed)) {
          room.seed = Number(msg.initialSeed);
        }
        room.moves = Math.max(0, Math.round(Number(msg.initialMoves) || 0));
      }

      rooms.set(room.code, room);
      info.roomCode = room.code;
      room.players.set(info.id, { ...info });
      sendJson(ws, { type: 'room_joined', room: serializeRoom(room), you: info.id });
      return;
    }

    if (msg.type === 'join_room') {
      const code = String(msg.code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendJson(ws, { type: 'room_error', error: `Room "${code || '?'}" not found. Check the 6-character code.` });
        return;
      }
      if (room.players.size >= 12) {
        sendJson(ws, { type: 'room_error', error: 'Room is full (max 12 players).' });
        return;
      }
      removePlayerFromRoom(info);
      if (msg.name) info.name = String(msg.name).trim().slice(0, 32) || info.name;
      info.roomCode = code;
      // Ensure distinct color inside the room when possible
      const usedColors = new Set(Array.from(room.players.values()).map((p) => p.color));
      if (usedColors.has(info.color)) {
        const free = PLAYER_COLORS.find((c) => !usedColors.has(c));
        if (free) info.color = free;
      }
      room.players.set(info.id, { ...info });
      room.lastActivity = Date.now();
      sendJson(ws, { type: 'room_joined', room: serializeRoom(room), you: info.id });
      broadcast(room, {
        type: 'player_joined',
        player: { id: info.id, name: info.name, color: info.color, avatar: info.avatar, provider: info.provider, isHost: false },
        players: serializePlayers(room)
      }, info.id);
      return;
    }

    if (msg.type === 'leave_room') {
      removePlayerFromRoom(info);
      sendJson(ws, { type: 'room_left' });
      return;
    }

    const room = info.roomCode ? rooms.get(info.roomCode) : null;
    if (!room) return;
    room.lastActivity = Date.now();

    if (msg.type === 'cursor_move') {
      broadcast(room, {
        type: 'cursor_move',
        playerId: info.id,
        name: info.name,
        color: info.color,
        x: Number(msg.x),
        y: Number(msg.y)
      }, info.id);
      return;
    }

    if (msg.type === 'pieces_grab') {
      const ids = Array.isArray(msg.pieceIds) ? msg.pieceIds.map(Number) : [];
      const grabbed = [];
      for (const pid of ids) {
        const piece = room.pieces.find((p) => p.id === pid);
        if (piece && (!piece.heldBy || piece.heldBy === info.id)) {
          piece.heldBy = info.id;
          grabbed.push(pid);
        }
      }
      if (grabbed.length > 0) {
        broadcast(room, {
          type: 'pieces_grabbed',
          playerId: info.id,
          color: info.color,
          pieceIds: grabbed
        }, info.id);
      } else {
        sendJson(ws, { type: 'grab_denied', pieceIds: ids });
      }
      return;
    }

    if (msg.type === 'pieces_move') {
      const updates = Array.isArray(msg.pieces) ? msg.pieces : [];
      const applied = [];
      for (const u of updates) {
        const piece = room.pieces.find((p) => p.id === Number(u.id));
        if (piece && (piece.heldBy === info.id || !piece.heldBy)) {
          piece.x = Number(u.x);
          piece.y = Number(u.y);
          piece.inTray = false;
          applied.push({ id: piece.id, x: piece.x, y: piece.y });
        }
      }
      if (applied.length > 0) {
        broadcast(room, {
          type: 'pieces_moved',
          playerId: info.id,
          pieces: applied
        }, info.id);
      }
      return;
    }

    if (msg.type === 'pieces_drop') {
      const updates = Array.isArray(msg.pieces) ? msg.pieces : [];
      for (const u of updates) {
        const piece = room.pieces.find((p) => p.id === Number(u.id));
        if (piece) {
          piece.x = Number(u.x);
          piece.y = Number(u.y);
          piece.inTray = Boolean(u.inTray);
          piece.placedCorrectly = Boolean(u.placedCorrectly);
          if (piece.heldBy === info.id) piece.heldBy = null;
        }
      }
      if (Array.isArray(msg.connections)) {
        room.connections = msg.connections.map(String);
      }
      if (msg.incrementMove) {
        room.moves += 1;
      }
      broadcast(room, {
        type: 'pieces_dropped',
        playerId: info.id,
        pieces: updates.map((u) => {
          const piece = room.pieces.find((p) => p.id === Number(u.id));
          return piece ? { ...piece } : null;
        }).filter(Boolean),
        connections: room.connections,
        moves: room.moves,
        snappedCount: Number(msg.snappedCount) || 0,
        newLinks: Number(msg.newLinks) || 0
      }, info.id);
      checkRoomCompletion(room);
      return;
    }

    if (msg.type === 'room_update_puzzle') {
      const puzzle = findPuzzleById(msg.puzzleId);
      const next = createRoomState({
        puzzleId: puzzle.id,
        gridCols: msg.gridCols || room.gridCols,
        gridRows: msg.gridRows || room.gridRows,
        hostId: room.hostId
      });
      room.puzzle = next.puzzle;
      room.gridCols = next.gridCols;
      room.gridRows = next.gridRows;
      room.seed = next.seed;
      room.pieces = next.pieces;
      room.connections = [];
      room.moves = 0;
      room.startedAt = Date.now();
      room.completedAt = null;
      broadcast(room, {
        type: 'room_reset',
        room: serializeRoom(room),
        byName: info.name
      });
      return;
    }

    if (msg.type === 'room_shuffle') {
      const next = createRoomState({
        puzzleId: room.puzzle.id,
        gridCols: room.gridCols,
        gridRows: room.gridRows,
        hostId: room.hostId
      });
      room.seed = next.seed;
      room.pieces = next.pieces;
      room.connections = [];
      room.moves = 0;
      room.startedAt = Date.now();
      room.completedAt = null;
      broadcast(room, {
        type: 'room_reset',
        room: serializeRoom(room),
        byName: info.name
      });
      return;
    }

    if (msg.type === 'room_reaction') {
      const allowed = ['👏', '✨', '🎉', '🔥', '❤️', '🙌'];
      const emoji = allowed.includes(msg.emoji) ? msg.emoji : '✨';
      broadcast(room, {
        type: 'room_reaction',
        playerId: info.id,
        name: info.name,
        color: info.color,
        emoji
      });
      return;
    }

    if (msg.type === 'room_chat') {
      const text = String(msg.text || '').trim().slice(0, 180);
      if (!text) return;
      const item = {
        id: crypto.randomBytes(4).toString('hex'),
        playerId: info.id,
        name: info.name,
        color: info.color,
        text,
        ts: Date.now()
      };
      room.chat.push(item);
      if (room.chat.length > 50) room.chat.shift();
      broadcast(room, { type: 'room_chat', message: item });
    }
  });

  ws.on('close', () => {
    removePlayerFromRoom(info);
  });
});

// Clean up idle rooms older than 2 hours
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [code, room] of rooms.entries()) {
    if (room.players.size === 0 && room.lastActivity < cutoff) {
      rooms.delete(code);
    }
  }
}, 10 * 60 * 1000).unref();

// SPA fallback
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Tessera Jigsaw Studio listening on http://localhost:${PORT}`);
  const p = getProvidersConfig();
  console.log(`Integrations -> Gemini AI: ${p.gemini ? 'ON' : 'fallback studio art'} | Google SSO: ${p.google ? 'ON' : 'demo'} | GitHub SSO: ${p.github ? 'ON' : 'demo'}`);
});
