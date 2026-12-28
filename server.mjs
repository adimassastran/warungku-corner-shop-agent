import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  addConfirmedTransaction,
  createReminderDraft,
  getCustomerDebts,
  getLowStockProducts,
  loadLedger,
  resetDemoData,
  saveClosingReport,
  updateReminderDraft,
} from './src/ledger.mjs';
import { extractTransaction } from './src/parser.mjs';
import {
  clearPineconeSearchCache,
  getConnectorStatusSummary,
  synthesizeSpeech,
  transcribeAudio,
  uploadClosingReport,
  upsertMemoryNotes,
} from './src/connectors.mjs';
import { answerShopQuestion } from './src/memory.mjs';
import {
  buildClosingSummary,
  buildPoliteReminderDraft,
  buildSpokenSummaryText,
  formatClosingReportMarkdown,
} from './src/closing.mjs';

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const MAX_JSON_BYTES = 128 * 1024;
const MAX_AUDIO_BYTES = Math.floor(1.5 * 1024 * 1024); // 1.5 MB cap for <=25s voice notes
const TEN_MINUTES_MS = 10 * 60_000;
const ONE_HOUR_MS = 60 * 60_000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// Lightweight in-memory sliding-window rate limiter (no background timers!)
const rateBuckets = new Map();

function checkRateLimit(key, limit, windowMs = 60_000) {
  const now = Date.now();
  const existing = rateBuckets.get(key) || [];
  const fresh = existing.filter((ts) => now - ts < windowMs);
  if (fresh.length >= limit) {
    rateBuckets.set(key, fresh);
    return false;
  }
  fresh.push(now);
  rateBuckets.set(key, fresh);
  // Opportunistic cleanup to keep memory tiny
  if (rateBuckets.size > 200) {
    for (const [k, arr] of rateBuckets.entries()) {
      if (arr.every((ts) => now - ts >= windowMs)) rateBuckets.delete(k);
    }
  }
  return true;
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'local';
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readRawBody(req, MAX_JSON_BYTES);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { statusCode: 400 });
  }
}

function shouldSimulateFailure(req, body = {}) {
  return (
    req.headers['x-simulate-connector-failure'] === '1' ||
    req.headers['x-simulate-connector-failure'] === 'true' ||
    body?.simulateFailure === true
  );
}

function buildStatePayload(ledger, connectors) {
  const debts = getCustomerDebts(ledger);
  const lowStock = getLowStockProducts(ledger);
  const closing = buildClosingSummary(ledger);

  return {
    shop: ledger.shop,
    sprite_name: process.env.SPRITE_NAME || 'warungku-agent',
    connectors,
    summary: {
      cash_received_today: closing.cash_received,
      new_credit_today: closing.new_credit,
      payments_received_today: closing.payments_received,
      total_unresolved_debt: closing.total_unresolved_debt,
      overdue_week_count: debts.filter((d) => d.older_than_week).length,
      low_stock_count: lowStock.length,
      transaction_count: ledger.transactions.length,
    },
    customers: ledger.customers,
    products: ledger.products,
    debts,
    low_stock: lowStock,
    transactions: [...ledger.transactions].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    ),
    closing_reports: ledger.closing_reports.slice(0, 10),
    reminder_drafts: ledger.reminder_drafts.slice(0, 20),
    limits: {
      max_audio_seconds: 25,
      max_audio_bytes: MAX_AUDIO_BYTES,
      general_rate_per_min: 60,
      stt_rate_per_10min: 8,
      closing_rate_per_10min: 5,
      reset_rate_per_10min: 3,
    },
  };
}

function serveStatic(req, res, pathname) {
  const cleanPath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  const isNoCache = ext === '.html' || path.basename(resolved) === 'sw.js' || ext === '.webmanifest';
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': isNoCache ? 'no-cache' : 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(resolved).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;
  const method = req.method || 'GET';
  const ip = getClientIp(req);

  try {
    if (pathname.startsWith('/api/')) {
      if (!checkRateLimit(`general:${ip}`, 60)) {
        return sendJson(res, 429, { error: 'Rate limit exceeded. Please wait a moment and try again.' });
      }
    }

    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'warungku-corner-shop-agent',
        sprite: process.env.SPRITE_NAME || 'warungku-agent',
        timestamp: new Date().toISOString(),
      });
    }

    if (method === 'GET' && pathname === '/api/state') {
      const refresh = urlObj.searchParams.get('refresh') === '1';
      const ledger = loadLedger();
      const connectors = await getConnectorStatusSummary(refresh);
      return sendJson(res, 200, buildStatePayload(ledger, connectors));
    }

    if (method === 'POST' && pathname === '/api/voice/transcribe') {
      if (!checkRateLimit(`stt:${ip}`, 8, TEN_MINUTES_MS) || !checkRateLimit('stt:global', 40, ONE_HOUR_MS)) {
        return sendJson(res, 429, { error: 'Voice rate limit reached. Please use text input or try again later.' });
      }
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('audio/')) {
        return sendJson(res, 415, { error: 'Unsupported media type. Upload audio/* content only.' });
      }
      const audioBuffer = await readRawBody(req, MAX_AUDIO_BYTES);
      if (audioBuffer.length === 0) {
        return sendJson(res, 400, { error: 'Empty audio upload. Please record again or use text input.' });
      }
      const simFail = shouldSimulateFailure(req);
      const result = await transcribeAudio(audioBuffer, contentType, { simulateFailure: simFail });
      return sendJson(res, result.ok ? 200 : 502, result);
    }

    if (method === 'POST' && pathname === '/api/transactions/extract') {
      const body = await readJsonBody(req);
      const ledger = loadLedger();
      const extracted = extractTransaction(ledger, body.text, {
        customerIdOverride: body.customerIdOverride || null,
        amountOverride: body.amountOverride || null,
        quantityOverride: body.quantityOverride || null,
      });
      return sendJson(res, 200, extracted);
    }

    if (method === 'POST' && pathname === '/api/transactions/confirm') {
      const body = await readJsonBody(req);
      const proposal = body.proposal;
      if (!proposal || !proposal.type || !proposal.source_text) {
        return sendJson(res, 400, { error: 'Missing confirmed proposal or original source_text.' });
      }
      const allowedTypes = ['sale', 'debt_payment', 'stock_addition'];
      if (!allowedTypes.includes(proposal.type)) {
        return sendJson(res, 400, { error: 'Unsupported transaction type.' });
      }
      const ledger = loadLedger();
      const { transaction, memoryNote } = addConfirmedTransaction(ledger, proposal);
      clearPineconeSearchCache();

      const simFail = shouldSimulateFailure(req, body);
      const pineconeSync = await upsertMemoryNotes([memoryNote], { simulateFailure: simFail });

      return sendJson(res, 201, {
        ok: true,
        transaction,
        memory_note: memoryNote,
        pinecone_sync: pineconeSync,
      });
    }

    if (method === 'POST' && pathname === '/api/memory/query') {
      if (!checkRateLimit(`connector:${ip}`, 20)) {
        return sendJson(res, 429, { error: 'Query rate limit reached. Please wait a minute.' });
      }
      const body = await readJsonBody(req);
      const ledger = loadLedger();
      const simFail = shouldSimulateFailure(req, body);
      const result = await answerShopQuestion(ledger, body.question, { simulateFailure: simFail });
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/api/closing/run') {
      if (!checkRateLimit(`closing:${ip}`, 5, TEN_MINUTES_MS) || !checkRateLimit('closing:global', 20, ONE_HOUR_MS)) {
        return sendJson(res, 429, { error: 'Closing report rate limit reached. Please wait a few minutes.' });
      }
      const body = await readJsonBody(req);
      const ledger = loadLedger();
      const simFail = shouldSimulateFailure(req, body);

      const summary = buildClosingSummary(ledger);
      const summaryHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({
          date: summary.date,
          cash_received: summary.cash_received,
          new_credit: summary.new_credit,
          payments_received: summary.payments_received,
          total_unresolved_debt: summary.total_unresolved_debt,
          today_transaction_count: summary.today_transaction_count,
          low_stock_items: summary.low_stock_items.map((p) => [p.id, p.stock_quantity]),
        }))
        .digest('hex')
        .slice(0, 16);

      const markdown = formatClosingReportMarkdown(summary);
      const spokenText = buildSpokenSummaryText(summary);

      // Deduplicate repeated closing clicks on unchanged ledger to avoid spamming Box uploads
      const existingMatch = !simFail
        ? ledger.closing_reports.find((r) => r.summary_hash === summaryHash && r.box_file_reference?.file_id)
        : null;

      let boxResult;
      if (existingMatch) {
        boxResult = {
          ok: true,
          usedBox: false,
          reused: true,
          file_id: existingMatch.box_file_reference.file_id,
          file_name: existingMatch.box_file_reference.file_name,
          folder_name: existingMatch.box_file_reference.folder_name,
          box_url: existingMatch.box_file_reference.box_url,
          uploaded_at: existingMatch.created_at,
        };
      } else {
        const filename = `warungku-closing-${summary.date}-${summaryHash.slice(0, 8)}.md`;
        boxResult = await uploadClosingReport(filename, markdown, { simulateFailure: simFail });
      }

      const ttsResult = await synthesizeSpeech(spokenText, { simulateFailure: simFail });

      const savedReport = existingMatch
        ? existingMatch
        : saveClosingReport(ledger, {
            date: summary.date,
            summary_hash: summaryHash,
            cash_received: summary.cash_received,
            new_credit: summary.new_credit,
            payments_received: summary.payments_received,
            total_unresolved_debt: summary.total_unresolved_debt,
            low_stock_items: summary.low_stock_items,
            unresolved_debts: summary.unresolved_debts,
            spoken_summary: spokenText,
            box_file_reference: boxResult.ok
              ? {
                  file_id: boxResult.file_id,
                  file_name: boxResult.file_name,
                  folder_name: boxResult.folder_name,
                  box_url: boxResult.box_url,
                }
              : null,
            box_status: boxResult.ok ? 'uploaded' : 'fallback_local_only',
            box_error: boxResult.ok ? null : boxResult.error,
            tts_status: ttsResult.ok ? (ttsResult.cached ? 'cached_wav' : 'deepgram_wav') : 'fallback_text_only',
          });

      return sendJson(res, 200, {
        ok: true,
        report: savedReport,
        summary,
        markdown_preview: markdown,
        spoken_text: spokenText,
        box: boxResult,
        tts: ttsResult.ok
          ? {
              ok: true,
              cached: ttsResult.cached,
              usedDeepgram: ttsResult.usedDeepgram,
              mimeType: ttsResult.mimeType,
              audioBase64: ttsResult.audioBase64,
            }
          : {
              ok: false,
              cached: false,
              usedDeepgram: false,
              error: ttsResult.error,
            },
      });
    }

    if (method === 'POST' && pathname === '/api/reminders/draft') {
      const body = await readJsonBody(req);
      const ledger = loadLedger();
      const draftData = buildPoliteReminderDraft(ledger, body.customerId || null);
      if (!draftData) {
        return sendJson(res, 200, { ok: false, empty: true, message: 'No unpaid debts found to draft a reminder for.' });
      }
      const draft = createReminderDraft(ledger, draftData);
      return sendJson(res, 201, { ok: true, draft });
    }

    const decisionMatch = pathname.match(/^\/api\/reminders\/([^/]+)\/decision$/);
    if (method === 'POST' && decisionMatch) {
      const body = await readJsonBody(req);
      const action = body.action;
      if (!['approve', 'reject', 'edit'].includes(action)) {
        return sendJson(res, 400, { error: 'Action must be approve, reject, or edit.' });
      }
      const ledger = loadLedger();
      const updated = updateReminderDraft(ledger, decodeURIComponent(decisionMatch[1]), {
        action,
        message_id: body.message_id,
        message_en: body.message_en,
      });
      if (!updated) {
        return sendJson(res, 404, { error: 'Reminder draft not found.' });
      }
      return sendJson(res, 200, { ok: true, draft: updated });
    }

    if (method === 'POST' && pathname === '/api/demo/reset') {
      if (!checkRateLimit(`reset:${ip}`, 3, TEN_MINUTES_MS) || !checkRateLimit('reset:global', 10, ONE_HOUR_MS)) {
        return sendJson(res, 429, { error: 'Demo reset rate limit reached. Please wait a few minutes.' });
      }
      const body = await readJsonBody(req);
      const ledger = resetDemoData();
      clearPineconeSearchCache();
      const simFail = shouldSimulateFailure(req, body);
      const pineconeSync = body.skipPinecone
        ? { ok: true, usedPinecone: false, skipped: true }
        : await upsertMemoryNotes(ledger.memory_notes, { simulateFailure: simFail });
      const connectors = await getConnectorStatusSummary(true);
      return sendJson(res, 200, {
        ok: true,
        pinecone_sync: pineconeSync,
        state: buildStatePayload(ledger, connectors),
      });
    }

    if (method === 'GET' && !pathname.startsWith('/api/')) {
      return serveStatic(req, res, pathname);
    }

    return sendJson(res, 404, { error: 'Route not found' });
  } catch (err) {
    const status = err.statusCode || 500;
    return sendJson(res, status, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`WarungKu — Corner Shop Agent listening on http://${HOST}:${PORT}`);
});
