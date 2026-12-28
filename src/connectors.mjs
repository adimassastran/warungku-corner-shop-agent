import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ensureDataDir } from './ledger.mjs';

const GATEWAY_LIST_URL = process.env.SPRITE_GATEWAY_LIST_URL || 'http://sprite.internal/v1/gateway/list';
const PINECONE_INDEX_NAME = 'warungku-memory';
const PINECONE_NAMESPACE = 'warungku';
const PINECONE_API_VERSION = '2025-10';
const BOX_FOLDER_NAME = 'WarungKu-Demo-Reports';
const TTS_CACHE_DIR = path.join(DATA_DIR, 'tts-cache');

let cachedConnections = null;
let cachedAt = 0;
let cachedBoxFolderId = null;
const pineconeSearchCache = new Map();
const PINECONE_CACHE_TTL_MS = 30_000;
const MAX_TTS_CACHE_FILES = 40;

function sanitizeError(provider, detail) {
  const msg = String(detail || '').toLowerCase();
  if (msg.includes('abort') || msg.includes('timed out') || msg.includes('timeout')) {
    return `${provider} timed out. Using local fallback.`;
  }
  if (msg.includes('http 401') || msg.includes('http 403')) {
    return `${provider} access unavailable. Using local fallback.`;
  }
  if (msg.includes('http 412') || msg.includes('initializing')) {
    return `${provider} index is initializing. Using local ledger fallback.`;
  }
  if (msg.includes('http 429')) {
    return `${provider} rate limit reached. Using local fallback.`;
  }
  return `${provider} is temporarily unavailable. Using local fallback.`;
}

function pruneTtsCache() {
  try {
    const files = fs
      .readdirSync(TTS_CACHE_DIR)
      .filter((f) => f.endsWith('.wav'))
      .map((f) => {
        const full = path.join(TTS_CACHE_DIR, f);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => a.mtime - b.mtime);
    while (files.length > MAX_TTS_CACHE_FILES) {
      const oldest = files.shift();
      fs.unlinkSync(oldest.full);
    }
  } catch {
    // Non-fatal cache cleanup
  }
}

export function clearPineconeSearchCache() {
  pineconeSearchCache.clear();
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverConnectors(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedConnections && now - cachedAt < 60000) {
    return cachedConnections;
  }

  const result = {
    deepgram: null,
    pinecone: null,
    box: null,
    gateway_available: false,
    error: null,
    checked_at: new Date().toISOString(),
  };

  try {
    const res = await fetchWithTimeout(GATEWAY_LIST_URL, {}, 5000);
    if (!res.ok) {
      throw new Error(`Gateway returned HTTP ${res.status}`);
    }
    const data = await res.json();
    result.gateway_available = true;
    const connections = Array.isArray(data.connections) ? data.connections : [];
    for (const provider of ['deepgram', 'pinecone', 'box']) {
      const conn = connections.find((c) => c.provider === provider);
      if (conn) {
        result[provider] = {
          connected: true,
          id: conn.id,
          display_name: conn.display_name || provider,
          gateway_base_url: conn.gateway_base_url,
          connection_type: conn.connection_type,
        };
      } else {
        result[provider] = { connected: false, error: 'Connector not granted to this Sprite' };
      }
    }
  } catch (err) {
    result.error = sanitizeError('Sprites gateway', err.name === 'AbortError' ? 'timeout' : err.message);
    for (const provider of ['deepgram', 'pinecone', 'box']) {
      result[provider] = { connected: false, error: 'Unavailable via gateway' };
    }
  }

  cachedConnections = result;
  cachedAt = now;
  return result;
}

export async function getConnectorStatusSummary(forceRefresh = false) {
  const discovered = await discoverConnectors(forceRefresh);
  return {
    sprite_name: process.env.SPRITE_NAME || 'warungku-agent',
    gateway_available: discovered.gateway_available,
    credentials_outside_sprite: true,
    deepgram: {
      connected: Boolean(discovered.deepgram?.connected),
      display_name: discovered.deepgram?.display_name || 'Deepgram',
      error: discovered.deepgram?.connected ? null : (discovered.deepgram?.error || 'Unavailable'),
    },
    pinecone: {
      connected: Boolean(discovered.pinecone?.connected),
      display_name: discovered.pinecone?.display_name || 'Pinecone',
      index: PINECONE_INDEX_NAME,
      error: discovered.pinecone?.connected ? null : (discovered.pinecone?.error || 'Unavailable'),
    },
    box: {
      connected: Boolean(discovered.box?.connected),
      display_name: discovered.box?.display_name || 'Box',
      folder: BOX_FOLDER_NAME,
      error: discovered.box?.connected ? null : (discovered.box?.error || 'Unavailable'),
    },
    checked_at: discovered.checked_at,
  };
}

// ---------------------------------------------------------------------------
// Deepgram STT + cached TTS
// ---------------------------------------------------------------------------

export async function transcribeAudio(audioBuffer, contentType = 'audio/webm', { simulateFailure = false } = {}) {
  if (simulateFailure) {
    return { ok: false, usedDeepgram: false, fallback: true, error: 'Simulated connector timeout/failure for Deepgram STT.' };
  }

  const connectors = await discoverConnectors();
  const base = connectors.deepgram?.gateway_base_url;
  if (!base) {
    return { ok: false, usedDeepgram: false, fallback: true, error: 'Deepgram connector is not available.' };
  }

  const attempts = [
    `${base}/v1/listen?model=nova-3&language=multi&smart_format=true`,
    `${base}/v1/listen?model=nova-2&language=id&smart_format=true`,
  ];

  let lastError = 'Deepgram transcription failed';
  for (const url of attempts) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': contentType || 'audio/webm' },
          body: audioBuffer,
        },
        15000
      );
      if (!res.ok) {
        const bodyText = await res.text();
        lastError = sanitizeError('Deepgram STT', `HTTP ${res.status}: ${bodyText.slice(0, 120)}`);
        if (res.status === 400) continue;
        break;
      }
      const data = await res.json();
      const alt = data?.results?.channels?.[0]?.alternatives?.[0];
      const transcript = (alt?.transcript || '').trim();
      return {
        ok: true,
        usedDeepgram: true,
        fallback: false,
        transcript,
        confidence: alt?.confidence ?? null,
      };
    } catch (err) {
      lastError = sanitizeError('Deepgram STT', err.name === 'AbortError' ? 'timeout' : err.message);
      break;
    }
  }

  return { ok: false, usedDeepgram: false, fallback: true, error: lastError };
}

export async function synthesizeSpeech(text, { simulateFailure = false } = {}) {
  const cleanText = String(text || '').trim().slice(0, 400);
  if (!cleanText) {
    return { ok: false, usedDeepgram: false, cached: false, error: 'No summary text to synthesize.' };
  }

  ensureDataDir();
  if (!fs.existsSync(TTS_CACHE_DIR)) {
    fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
  }

  const hash = crypto.createHash('sha256').update(`aura-2-thalia-en:${cleanText}`).digest('hex').slice(0, 24);
  const cachePath = path.join(TTS_CACHE_DIR, `${hash}.wav`);

  if (!simulateFailure && fs.existsSync(cachePath)) {
    const buf = fs.readFileSync(cachePath);
    return {
      ok: true,
      usedDeepgram: false,
      cached: true,
      mimeType: 'audio/wav',
      audioBase64: buf.toString('base64'),
      bytes: buf.length,
    };
  }

  if (simulateFailure) {
    return { ok: false, usedDeepgram: false, cached: false, error: 'Simulated connector timeout/failure for Deepgram TTS. Showing text summary fallback.' };
  }

  const connectors = await discoverConnectors();
  const base = connectors.deepgram?.gateway_base_url;
  if (!base) {
    return { ok: false, usedDeepgram: false, cached: false, error: 'Deepgram connector is not available.' };
  }

  try {
    const res = await fetchWithTimeout(
      `${base}/v1/speak?model=aura-2-thalia-en&encoding=linear16&container=wav`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText }),
      },
      15000
    );
    if (!res.ok) {
      const bodyText = await res.text();
      return { ok: false, usedDeepgram: false, cached: false, error: sanitizeError('Deepgram TTS', `HTTP ${res.status}: ${bodyText.slice(0, 120)}`) };
    }
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    fs.writeFileSync(cachePath, buf);
    pruneTtsCache();
    return {
      ok: true,
      usedDeepgram: true,
      cached: false,
      mimeType: 'audio/wav',
      audioBase64: buf.toString('base64'),
      bytes: buf.length,
    };
  } catch (err) {
    return { ok: false, usedDeepgram: false, cached: false, error: sanitizeError('Deepgram TTS', err.name === 'AbortError' ? 'timeout' : err.message) };
  }
}

// ---------------------------------------------------------------------------
// Pinecone semantic memory (NOT the source of truth for money)
// ---------------------------------------------------------------------------

export async function ensurePineconeIndex({ simulateFailure = false } = {}) {
  if (simulateFailure) {
    return { ok: false, error: 'Simulated Pinecone failure.' };
  }
  const connectors = await discoverConnectors();
  const base = connectors.pinecone?.gateway_base_url;
  if (!base) {
    return { ok: false, error: 'Pinecone connector is not available.' };
  }

  try {
    const listRes = await fetchWithTimeout(`${base}/indexes`, {
      headers: { 'X-Pinecone-API-Version': PINECONE_API_VERSION },
    }, 10000);
    if (!listRes.ok) {
      const txt = await listRes.text();
      return { ok: false, error: `Pinecone list indexes HTTP ${listRes.status}: ${txt.slice(0, 200)}` };
    }
    const listData = await listRes.json();
    const existing = (listData.indexes || []).find((idx) => idx.name === PINECONE_INDEX_NAME);
    if (existing) {
      return { ok: true, index: PINECONE_INDEX_NAME, host: existing.host || null, created: false };
    }

    const createRes = await fetchWithTimeout(`${base}/indexes/create-for-model`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Pinecone-API-Version': PINECONE_API_VERSION,
      },
      body: JSON.stringify({
        name: PINECONE_INDEX_NAME,
        cloud: 'aws',
        region: 'us-east-1',
        embed: {
          model: 'multilingual-e5-large',
          field_map: { text: 'chunk_text' },
        },
      }),
    }, 20000);

    if (!createRes.ok) {
      const txt = await createRes.text();
      return { ok: false, error: `Pinecone create index HTTP ${createRes.status}: ${txt.slice(0, 240)}` };
    }

    const createdData = await createRes.json();
    return { ok: true, index: PINECONE_INDEX_NAME, host: createdData.host || null, created: true };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'Pinecone index check timed out.' : err.message };
  }
}

export async function upsertMemoryNotes(notes, { simulateFailure = false } = {}) {
  if (simulateFailure) {
    return { ok: false, usedPinecone: false, error: 'Simulated Pinecone upsert failure.' };
  }
  if (!Array.isArray(notes) || notes.length === 0) {
    return { ok: true, usedPinecone: false, upserted: 0 };
  }

  const ensured = await ensurePineconeIndex();
  if (!ensured.ok) {
    return { ok: false, usedPinecone: false, error: ensured.error };
  }

  const connectors = await discoverConnectors();
  const base = connectors.pinecone?.gateway_base_url;
  const ndjson = notes
    .map((n) =>
      JSON.stringify({
        _id: n.id,
        chunk_text: n.text,
        source_transaction_id: n.source_transaction_id || '',
        related_customer: n.related_customer || '',
        related_product: n.related_product || '',
        created_at: n.created_at || new Date().toISOString(),
      })
    )
    .join('\n');

  try {
    const res = await fetchWithTimeout(
      `${base}/indexes/${PINECONE_INDEX_NAME}/records/namespaces/${PINECONE_NAMESPACE}/upsert`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-ndjson',
          'X-Pinecone-API-Version': PINECONE_API_VERSION,
        },
        body: ndjson,
      },
      15000
    );
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, usedPinecone: false, error: `Pinecone upsert HTTP ${res.status}: ${txt.slice(0, 220)}` };
    }
    return { ok: true, usedPinecone: true, upserted: notes.length, index: PINECONE_INDEX_NAME };
  } catch (err) {
    return { ok: false, usedPinecone: false, error: err.name === 'AbortError' ? 'Pinecone upsert timed out.' : err.message };
  }
}

export async function searchMemory(query, topK = 5, { simulateFailure = false } = {}) {
  if (simulateFailure) {
    return { ok: false, usedPinecone: false, hits: [], error: 'Simulated Pinecone search timeout/failure. Using deterministic local ledger only.' };
  }

  const normalizedQuery = String(query || '').trim().toLowerCase();
  const cacheKey = `${normalizedQuery}:${topK}`;
  const cached = pineconeSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < PINECONE_CACHE_TTL_MS) {
    return { ...cached.result, cached: true };
  }

  const connectors = await discoverConnectors();
  const base = connectors.pinecone?.gateway_base_url;
  if (!base) {
    return { ok: false, usedPinecone: false, hits: [], error: 'Pinecone connector is not available.' };
  }

  try {
    const res = await fetchWithTimeout(
      `${base}/indexes/${PINECONE_INDEX_NAME}/records/namespaces/${PINECONE_NAMESPACE}/search`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Pinecone-API-Version': PINECONE_API_VERSION,
        },
        body: JSON.stringify({
          query: {
            inputs: { text: String(query || '').trim() },
            top_k: topK,
          },
          fields: ['chunk_text', 'source_transaction_id', 'related_customer', 'related_product', 'created_at'],
        }),
      },
      12000
    );

    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, usedPinecone: false, hits: [], error: sanitizeError('Pinecone', `HTTP ${res.status}: ${txt.slice(0, 120)}`) };
    }
    const data = await res.json();
    const rawHits = data?.result?.hits || [];
    const hits = rawHits.map((h) => ({
      id: h._id,
      score: typeof h._score === 'number' ? Number(h._score.toFixed(4)) : null,
      text: h.fields?.chunk_text || '',
      source_transaction_id: h.fields?.source_transaction_id || '',
      related_customer: h.fields?.related_customer || '',
      related_product: h.fields?.related_product || '',
      created_at: h.fields?.created_at || '',
    }));
    const result = { ok: true, usedPinecone: true, cached: false, hits, index: PINECONE_INDEX_NAME };
    pineconeSearchCache.set(cacheKey, { at: Date.now(), result });
    return result;
  } catch (err) {
    return {
      ok: false,
      usedPinecone: false,
      hits: [],
      error: sanitizeError('Pinecone', err.name === 'AbortError' ? 'timeout' : err.message),
    };
  }
}

// ---------------------------------------------------------------------------
// Box closing reports
// ---------------------------------------------------------------------------

async function ensureBoxFolder(base) {
  if (cachedBoxFolderId) return cachedBoxFolderId;

  const listRes = await fetchWithTimeout(`${base}/2.0/folders/0/items?limit=100`, {}, 10000);
  if (!listRes.ok) {
    throw new Error(`Box list folder HTTP ${listRes.status}`);
  }
  const listData = await listRes.json();
  const existing = (listData.entries || []).find(
    (entry) => entry.type === 'folder' && entry.name === BOX_FOLDER_NAME
  );
  if (existing) {
    cachedBoxFolderId = existing.id;
    return existing.id;
  }

  const createRes = await fetchWithTimeout(`${base}/2.0/folders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: BOX_FOLDER_NAME,
      parent: { id: '0' },
    }),
  }, 10000);

  if (createRes.status === 409) {
    const conflict = await createRes.json().catch(() => null);
    const conflictId = conflict?.context_info?.conflicts?.[0]?.id;
    if (conflictId) {
      cachedBoxFolderId = conflictId;
      return conflictId;
    }
  }

  if (!createRes.ok) {
    const txt = await createRes.text();
    throw new Error(`Box create folder HTTP ${createRes.status}: ${txt.slice(0, 180)}`);
  }
  const created = await createRes.json();
  cachedBoxFolderId = created.id;
  return created.id;
}

export async function uploadClosingReport(filename, markdownContent, { simulateFailure = false } = {}) {
  if (simulateFailure) {
    return {
      ok: false,
      usedBox: false,
      error: 'Simulated Box connector timeout/failure. Closing report preserved locally.',
    };
  }

  const connectors = await discoverConnectors();
  const base = connectors.box?.gateway_base_url;
  if (!base) {
    return { ok: false, usedBox: false, error: 'Box connector is not available.' };
  }

  try {
    const folderId = await ensureBoxFolder(base);

    const form = new FormData();
    // Box requires attributes BEFORE file in multipart upload
    form.append('attributes', JSON.stringify({ name: filename, parent: { id: folderId } }));
    form.append('file', new Blob([markdownContent], { type: 'text/markdown' }), filename);

    const res = await fetchWithTimeout(`${base}/upload/files/content`, {
      method: 'POST',
      body: form,
    }, 15000);

    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, usedBox: false, error: sanitizeError('Box', `HTTP ${res.status}: ${txt.slice(0, 120)}`) };
    }

    const data = await res.json();
    const entry = data?.entries?.[0];
    if (!entry) {
      return { ok: false, usedBox: false, error: 'Box upload returned no file entry.' };
    }

    return {
      ok: true,
      usedBox: true,
      file_id: entry.id,
      file_name: entry.name,
      folder_id: folderId,
      folder_name: BOX_FOLDER_NAME,
      box_url: `https://app.box.com/file/${entry.id}`,
      uploaded_at: new Date().toISOString(),
    };
  } catch (err) {
    return { ok: false, usedBox: false, error: sanitizeError('Box', err.name === 'AbortError' ? 'timeout' : err.message) };
  }
}
