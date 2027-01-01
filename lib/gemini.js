'use strict';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

async function brainstormPuzzleIdea(apiKey, themeHint = '') {
  const prompt = [
    'Invent ONE vivid, colorful, richly detailed illustration concept specifically great for a jigsaw puzzle.',
    'Avoid large blank skies, plain solid colors, text, words, or borders.',
    'Include distinct visual landmarks, textures, warm daylight, and harmonious varied colors.',
    themeHint ? `Preferred theme/mood: ${themeHint}` : 'Choose a surprising, charming scene from anywhere in the world or imagination.',
    'Respond ONLY with valid JSON: {"title":"Short 2-4 word title","prompt":"Detailed 1-2 sentence image prompt ending with: painterly illustration style, no text, no borders, no watermark"}'
  ].join('\n');

  const res = await fetch(
    `${GEMINI_API_BASE}/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 1.0,
          responseMimeType: 'application/json'
        }
      })
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini text API (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  try {
    const parsed = JSON.parse(raw);
    if (parsed.title && parsed.prompt) {
      return {
        title: String(parsed.title).slice(0, 48),
        prompt: String(parsed.prompt)
      };
    }
  } catch {
    // Fallback parsing below
  }
  return {
    title: 'Gemini Horizon',
    prompt: `Richly detailed colorful illustration of ${themeHint || 'a lively coastal hillside village with sailboats, flower markets, and warm sunlit roofs'}, painterly style, distinct color zones great for a jigsaw puzzle, no text, no borders, no watermark`
  };
}

async function generateImageWithGemini(apiKey, imagePrompt) {
  // Primary: gemini-2.5-flash-image generateContent
  const flashImgRes = await fetch(
    `${GEMINI_API_BASE}/models/gemini-2.5-flash-image:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: imagePrompt }] }],
        generationConfig: {
          responseModalities: ['IMAGE', 'TEXT']
        }
      })
    }
  );

  if (flashImgRes.ok) {
    const data = await flashImgRes.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find((p) => p.inlineData && p.inlineData.data);
    if (imgPart) {
      return {
        buffer: Buffer.from(imgPart.inlineData.data, 'base64'),
        mimeType: imgPart.inlineData.mimeType || 'image/png',
        model: 'gemini-2.5-flash-image'
      };
    }
  }

  // Fallback: Imagen 3 predict endpoint
  const imagenRes = await fetch(
    `${GEMINI_API_BASE}/models/imagen-3.0-generate-002:predict?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt: imagePrompt }],
        parameters: {
          sampleCount: 1,
          aspectRatio: '4:3'
        }
      })
    }
  );

  if (!imagenRes.ok) {
    const errText = await imagenRes.text();
    throw new Error(`Gemini image generation failed (${imagenRes.status}): ${errText.slice(0, 260)}`);
  }

  const imagenData = await imagenRes.json();
  const b64 = imagenData?.predictions?.[0]?.bytesBase64Encoded;
  if (!b64) {
    throw new Error('Gemini image response did not include image bytes.');
  }

  return {
    buffer: Buffer.from(b64, 'base64'),
    mimeType: imagenData?.predictions?.[0]?.mimeType || 'image/png',
    model: 'imagen-3.0-generate-002'
  };
}

async function generateRandomPuzzleWithGemini(apiKey, options = {}) {
  const customPrompt = (options.customPrompt || '').trim();
  const themeHint = (options.theme || '').trim();

  let title;
  let finalPrompt;
  if (customPrompt) {
    title = customPrompt.slice(0, 40).replace(/[.!?]+$/, '');
    title = title.charAt(0).toUpperCase() + title.slice(1);
    finalPrompt = `${customPrompt}. Vibrant richly detailed painterly illustration ideal for a jigsaw puzzle, varied distinct color zones, crisp daylight, no text, no borders, no watermark.`;
  } else {
    const idea = await brainstormPuzzleIdea(apiKey, themeHint);
    title = idea.title;
    finalPrompt = idea.prompt;
  }

  const image = await generateImageWithGemini(apiKey, finalPrompt);
  return {
    title,
    prompt: finalPrompt,
    theme: themeHint || 'Gemini AI',
    ...image
  };
}

module.exports = { generateRandomPuzzleWithGemini };
