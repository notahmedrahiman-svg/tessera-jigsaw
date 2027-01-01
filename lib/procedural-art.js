'use strict';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SCENES = [
  {
    name: 'Terracotta Ridge',
    theme: 'Mediterranean Hillside',
    skyTop: '#2D6B8E',
    skyMid: '#7BB5C9',
    skyBot: '#F7D29A',
    sun: '#FFF2C2',
    layers: ['#3C6E71', '#4E827A', '#C87D55', '#E0A458', '#A44A3F'],
    accent: '#F4E4C1',
    style: 'coastal'
  },
  {
    name: 'Lantern Harbor',
    theme: 'Twilight Waterfront',
    skyTop: '#1D3557',
    skyMid: '#457B9D',
    skyBot: '#E76F51',
    sun: '#F9C74F',
    layers: ['#264653', '#2A6F7B', '#3D7A80', '#E9C46A', '#D65A31'],
    accent: '#FFE5B4',
    style: 'harbor'
  },
  {
    name: 'Emerald Terraces',
    theme: 'Misty Highlands',
    skyTop: '#4A7C8C',
    skyMid: '#9CC4B2',
    skyBot: '#F6E8C3',
    sun: '#FFF7D6',
    layers: ['#2C5E4F', '#3E7B5A', '#6FA16E', '#A8C66C', '#E09F3E'],
    accent: '#FFFFFF',
    style: 'alpine'
  },
  {
    name: 'Citrus Mosaic',
    theme: 'Botanical Courtyard',
    skyTop: '#1E6091',
    skyMid: '#52B69A',
    skyBot: '#D9ED92',
    sun: '#FFD166',
    layers: ['#184E77', '#B5179E', '#F77F00', '#3E8E7E', '#EF476F'],
    accent: '#FFF8E7',
    style: 'mosaic'
  },
  {
    name: 'Saffron Dunes',
    theme: 'Desert Oasis',
    skyTop: '#264653',
    skyMid: '#C06C84',
    skyBot: '#F8B195',
    sun: '#FFF1B5',
    layers: ['#6C5B7B', '#B56576', '#E07A5F', '#D99B52', '#3D5A80'],
    accent: '#FFE8D6',
    style: 'desert'
  },
  {
    name: 'Nordic Fjord',
    theme: 'Aurora Village',
    skyTop: '#144552',
    skyMid: '#2D6A4F',
    skyBot: '#B7E4C7',
    sun: '#F9E79F',
    layers: ['#1B4332', '#2E6F9E', '#4895EF', '#BC4749', '#E09F3E'],
    accent: '#FAF3E0',
    style: 'fjord'
  }
];

function generateMountainPath(rand, yBase, amp, width, height, steps = 9) {
  let d = `M 0 ${height} L 0 ${Math.round(yBase)}`;
  const stepW = width / steps;
  for (let i = 1; i <= steps; i++) {
    const x = Math.round(i * stepW);
    const y = Math.round(yBase + (rand() - 0.5) * amp * 2);
    const prevX = Math.round((i - 0.5) * stepW);
    const cpY = Math.round(yBase + (rand() - 0.5) * amp * 2.2);
    d += ` Q ${prevX} ${cpY} ${x} ${y}`;
  }
  d += ` L ${width} ${height} Z`;
  return d;
}

function generateProceduralPuzzleSvg(customPrompt = '') {
  const seed = Math.floor(Math.random() * 1e9);
  const rand = mulberry32(seed);
  const W = 1200;
  const H = 900;
  const scene = SCENES[Math.floor(rand() * SCENES.length)];
  const sunX = Math.round(W * (0.2 + rand() * 0.6));
  const sunY = Math.round(H * (0.18 + rand() * 0.22));
  const sunR = Math.round(62 + rand() * 34);

  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`);
  parts.push(`<defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${scene.skyTop}"/>
      <stop offset="55%" stop-color="${scene.skyMid}"/>
      <stop offset="100%" stop-color="${scene.skyBot}"/>
    </linearGradient>
    <radialGradient id="sunGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${scene.sun}" stop-opacity="1"/>
      <stop offset="45%" stop-color="${scene.sun}" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="${scene.sun}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="water" x1="0" y1="0" x2="1" y2="0.2">
      <stop offset="0%" stop-color="${scene.layers[0]}"/>
      <stop offset="50%" stop-color="${scene.layers[1]}"/>
      <stop offset="100%" stop-color="${scene.skyMid}"/>
    </linearGradient>
  </defs>`);

  // Sky backdrop
  parts.push(`<rect width="${W}" height="${H}" fill="url(#sky)"/>`);

  // Decorative sky bands / geometric sun rays for visual richness across grid cells
  parts.push(`<circle cx="${sunX}" cy="${sunY}" r="${sunR * 2.8}" fill="url(#sunGlow)"/>`);
  parts.push(`<circle cx="${sunX}" cy="${sunY}" r="${sunR}" fill="${scene.sun}"/>`);
  for (let i = 0; i < 6; i++) {
    const cx = Math.round(rand() * W);
    const cy = Math.round(70 + rand() * 240);
    const rx = Math.round(70 + rand() * 90);
    const ry = Math.round(18 + rand() * 22);
    parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${scene.accent}" opacity="${(0.28 + rand() * 0.25).toFixed(2)}"/>`);
  }

  if (scene.style === 'mosaic') {
    // Rich stained-glass / botanical tile mosaic so every piece has distinct geometry
    const tileCols = 10;
    const tileRows = 8;
    const tw = W / tileCols;
    const th = H / tileRows;
    const palette = ['#1E6091', '#2A9D8F', '#E9C46A', '#F4A261', '#E76F51', '#D62828', '#457B9D', '#52B69A', '#F77F00', '#3E7B5A'];
    for (let r = 0; r < tileRows; r++) {
      for (let c = 0; c < tileCols; c++) {
        const x = c * tw;
        const y = r * th;
        const c1 = palette[Math.floor(rand() * palette.length)];
        const c2 = palette[Math.floor(rand() * palette.length)];
        const c3 = palette[Math.floor(rand() * palette.length)];
        parts.push(`<rect x="${x}" y="${y}" width="${tw}" height="${th}" fill="${c1}" stroke="#F6EFE2" stroke-width="5"/>`);
        if ((r + c) % 2 === 0) {
          parts.push(`<circle cx="${x + tw / 2}" cy="${y + th / 2}" r="${Math.min(tw, th) * 0.36}" fill="${c2}" stroke="#F6EFE2" stroke-width="3"/>`);
          parts.push(`<polygon points="${x + tw / 2},${y + th * 0.22} ${x + tw * 0.72},${y + th / 2} ${x + tw / 2},${y + th * 0.78} ${x + tw * 0.28},${y + th / 2}" fill="${c3}"/>`);
        } else {
          parts.push(`<path d="M ${x} ${y} Q ${x + tw / 2} ${y + th / 2} ${x + tw} ${y} L ${x + tw} ${y + th} Q ${x + tw / 2} ${y + th / 2} ${x} ${y + th} Z" fill="${c2}" opacity="0.88"/>`);
          parts.push(`<circle cx="${x + tw / 2}" cy="${y + th / 2}" r="${Math.min(tw, th) * 0.19}" fill="${scene.accent}"/>`);
        }
      }
    }
    // Central botanical medallion
    parts.push(`<circle cx="${W / 2}" cy="${H / 2}" r="220" fill="#FAF4E8" opacity="0.92" stroke="#3B2F2A" stroke-width="8"/>`);
    for (let i = 0; i < 12; i++) {
      const ang = (i * Math.PI * 2) / 12;
      const px = W / 2 + Math.cos(ang) * 118;
      const py = H / 2 + Math.sin(ang) * 118;
      const col = palette[i % palette.length];
      parts.push(`<ellipse cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" rx="68" ry="26" fill="${col}" transform="rotate(${(i * 30).toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)})" stroke="#FAF4E8" stroke-width="3"/>`);
    }
    parts.push(`<circle cx="${W / 2}" cy="${H / 2}" r="54" fill="#F4A261" stroke="#3B2F2A" stroke-width="5"/>`);
  } else {
    // Distant hills & peaks
    parts.push(`<path d="${generateMountainPath(rand, 390, 88, W, H, 8)}" fill="${scene.layers[0]}" opacity="0.72"/>`);
    parts.push(`<path d="${generateMountainPath(rand, 470, 72, W, H, 9)}" fill="${scene.layers[1]}" opacity="0.9"/>`);

    // Water band for coastal / harbor / fjord
    if (scene.style === 'coastal' || scene.style === 'harbor' || scene.style === 'fjord') {
      const waterY = 580;
      parts.push(`<rect x="0" y="${waterY}" width="${W}" height="${H - waterY}" fill="url(#water)"/>`);
      for (let i = 0; i < 18; i++) {
        const wy = waterY + 18 + i * 16;
        const wx = Math.round(rand() * (W - 220));
        const ww = Math.round(80 + rand() * 190);
        parts.push(`<rect x="${wx}" y="${wy}" width="${ww}" height="4" rx="2" fill="${scene.sun}" opacity="${(0.18 + rand() * 0.35).toFixed(2)}"/>`);
      }
      // Sailboats
      for (let b = 0; b < 4; b++) {
        const bx = 180 + b * 240 + Math.round((rand() - 0.5) * 90);
        const by = 635 + Math.round(rand() * 120);
        const s = 0.7 + rand() * 0.6;
        parts.push(`<g transform="translate(${bx},${by}) scale(${s.toFixed(2)})">
          <path d="M -42 0 L 42 0 L 28 18 L -28 18 Z" fill="#5A3928"/>
          <path d="M -2 -2 L -2 -76 L 34 -12 Z" fill="${b % 2 === 0 ? '#FAF3E0' : scene.layers[4]}"/>
          <path d="M -6 -10 L -6 -62 L -32 -10 Z" fill="${b % 2 === 0 ? scene.layers[3] : '#FAF3E0'}"/>
        </g>`);
      }
    } else {
      parts.push(`<path d="${generateMountainPath(rand, 585, 60, W, H, 7)}" fill="${scene.layers[2]}"/>`);
      parts.push(`<path d="${generateMountainPath(rand, 680, 48, W, H, 8)}" fill="${scene.layers[3]}"/>`);
    }

    // Charming colorful houses / village band
    const houseCount = 9;
    const houseColors = ['#E76F51', '#F4A261', '#E9C46A', '#FAF3E0', '#C15B3E', '#2A9D8F', '#457B9D', '#D65A31'];
    for (let i = 0; i < houseCount; i++) {
      const hx = 60 + i * 122 + Math.round((rand() - 0.5) * 28);
      const hy = (scene.style === 'coastal' || scene.style === 'harbor' || scene.style === 'fjord')
        ? 495 + Math.round(rand() * 68)
        : 540 + Math.round(rand() * 125);
      const hw = 54 + Math.round(rand() * 44);
      const hh = 56 + Math.round(rand() * 68);
      const col = houseColors[Math.floor(rand() * houseColors.length)];
      const roofCol = rand() > 0.5 ? '#8C3B2B' : '#3B2F2A';
      parts.push(`<g>
        <rect x="${hx}" y="${hy}" width="${hw}" height="${hh}" rx="2" fill="${col}" stroke="#3B2F2A" stroke-width="2" opacity="0.96"/>
        <polygon points="${hx - 6},${hy + 2} ${hx + hw / 2},${hy - 28} ${hx + hw + 6},${hy + 2}" fill="${roofCol}"/>
        <rect x="${hx + 10}" y="${hy + 14}" width="11" height="15" rx="1" fill="#F9E79F" stroke="#3B2F2A" stroke-width="1.5"/>
        <rect x="${hx + hw - 21}" y="${hy + 14}" width="11" height="15" rx="1" fill="#F9E79F" stroke="#3B2F2A" stroke-width="1.5"/>
        ${hh > 80 ? `<rect x="${hx + hw / 2 - 8}" y="${hy + hh - 26}" width="16" height="26" fill="#4A332D"/>` : ''}
      </g>`);
    }

    // Hot air balloons / glowing lanterns for upper-sky jigsaw landmarks
    const floatCount = 5;
    for (let i = 0; i < floatCount; i++) {
      const fx = 110 + i * 240 + Math.round((rand() - 0.5) * 90);
      const fy = 120 + Math.round(rand() * 210);
      const fr = 28 + Math.round(rand() * 24);
      const colA = houseColors[Math.floor(rand() * houseColors.length)];
      const colB = houseColors[Math.floor(rand() * houseColors.length)];
      parts.push(`<g>
        <ellipse cx="${fx}" cy="${fy}" rx="${fr}" ry="${Math.round(fr * 1.18)}" fill="${colA}" stroke="#3B2F2A" stroke-width="2"/>
        <ellipse cx="${fx}" cy="${fy}" rx="${Math.round(fr * 0.52)}" ry="${Math.round(fr * 1.18)}" fill="${colB}" opacity="0.88"/>
        <line x1="${fx - 6}" y1="${fy + fr * 1.12}" x2="${fx - 8}" y2="${fy + fr * 1.48}" stroke="#3B2F2A" stroke-width="2"/>
        <line x1="${fx + 6}" y1="${fy + fr * 1.12}" x2="${fx + 8}" y2="${fy + fr * 1.48}" stroke="#3B2F2A" stroke-width="2"/>
        <rect x="${fx - 10}" y="${fy + fr * 1.45}" width="20" height="14" rx="2" fill="#6D5447"/>
      </g>`);
    }

    // Foreground framing trees & botanical clusters
    for (let i = 0; i < 12; i++) {
      const tx = i < 6 ? 20 + i * 48 : W - 20 - (i - 6) * 48;
      const ty = 740 + Math.round(rand() * 140);
      const r = 38 + Math.round(rand() * 48);
      const treeCol = i % 3 === 0 ? '#264E36' : i % 3 === 1 ? '#3E7B5A' : '#588157';
      parts.push(`<circle cx="${tx}" cy="${ty}" r="${r}" fill="${treeCol}" stroke="#1B4332" stroke-width="2" opacity="0.92"/>`);
      if (rand() > 0.35) {
        parts.push(`<circle cx="${tx + (rand() - 0.5) * 28}" cy="${ty - 10}" r="7" fill="${i % 2 === 0 ? '#E76F51' : '#F4D35E'}"/>`);
        parts.push(`<circle cx="${tx + (rand() - 0.5) * 32}" cy="${ty + 12}" r="6" fill="#F6AE2D"/>`);
      }
    }

    // Crisp foreground arch bridge / ribbon
    parts.push(`<path d="M 0 835 Q 300 730 600 810 T 1200 770 L 1200 900 L 0 900 Z" fill="${scene.layers[4]}" opacity="0.55"/>`);
  }

  parts.push(`</svg>`);

  const titleSuffix = customPrompt.trim()
    ? customPrompt.trim().slice(0, 32)
    : scene.name;
  const title = customPrompt.trim()
    ? titleSuffix.charAt(0).toUpperCase() + titleSuffix.slice(1)
    : `${scene.name} #${String(seed % 900 + 100)}`;

  return {
    title,
    theme: scene.theme,
    svg: parts.join('\n')
  };
}

module.exports = { generateProceduralPuzzleSvg };
