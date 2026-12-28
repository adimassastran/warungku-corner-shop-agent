const state = {
  data: null,
  currentProposal: null,
  lastText: '',
  mediaRecorder: null,
  audioChunks: [],
  recordInterval: null,
  recordSeconds: 0,
};

const MAX_RECORD_SECONDS = 25;

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatIDR(amount) {
  const n = Math.round(Number(amount) || 0);
  return `Rp ${n.toLocaleString('id-ID')}`;
}

function showAlert(el, message, kind = 'info') {
  el.className = `alert ${kind === 'error' ? 'alert-error' : kind === 'warn' ? 'alert-warn' : kind === 'ok' ? 'alert-ok' : ''}`;
  el.textContent = message;
  el.classList.remove('hidden');
}

function hideAlert(el) {
  el.classList.add('hidden');
}

function simFailHeaders() {
  return $('toggle-sim-fail').checked ? { 'X-Simulate-Connector-Failure': '1' } : {};
}

async function api(path, options = {}) {
  const headers = {
    ...(options.headers || {}),
    ...simFailHeaders(),
  };
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (HTTP ${res.status})`);
  }
  return data;
}

function renderState(data) {
  state.data = data;
  $('shop-name').textContent = data.shop.name;
  $('kpi-cash').textContent = formatIDR(data.summary.cash_received_today);
  $('kpi-credit').textContent = formatIDR(data.summary.new_credit_today);
  $('kpi-debt').textContent = formatIDR(data.summary.total_unresolved_debt);
  $('kpi-overdue').textContent = String(data.summary.overdue_week_count);
  $('kpi-lowstock').textContent = String(data.summary.low_stock_count);
  $('proof-sprite').textContent = data.sprite_name;

  // Connector badges
  const badges = [];
  for (const key of ['deepgram', 'pinecone', 'box']) {
    const c = data.connectors[key];
    badges.push(
      `<span class="badge ${c.connected ? 'badge-ok' : 'badge-off'}" title="${escapeHtml(c.error || 'Connected via Sprites gateway')}">${escapeHtml(key)}: ${c.connected ? 'connected' : 'fallback'}</span>`
    );
  }
  $('connector-badges').innerHTML = badges.join('');

  // Debtor select
  const select = $('debtor-select');
  if (data.debts.length === 0) {
    select.innerHTML = '<option value="">No unpaid debts</option>';
    $('btn-draft-reminder').disabled = true;
  } else {
    $('btn-draft-reminder').disabled = false;
    select.innerHTML = data.debts
      .map(
        (d) =>
          `<option value="${escapeHtml(d.customer_id)}">${escapeHtml(d.customer_name)} — ${formatIDR(d.outstanding_amount)} (${d.days_overdue}d ago${d.older_than_week ? ', >7d' : ''})</option>`
      )
      .join('');
  }

  renderReminders(data.reminder_drafts || []);
  renderLedgerTables(data);
}

function renderReminders(drafts) {
  const container = $('reminder-list');
  if (!drafts.length) {
    container.innerHTML = '<p class="empty-state">No reminder drafts yet. Select a debtor and click <strong>Draft Reminder</strong>.</p>';
    return;
  }

  container.innerHTML = drafts
    .map((d) => {
      const badgeClass =
        d.status === 'approved_demo_only'
          ? 'badge-ok'
          : d.status === 'rejected'
          ? 'badge-off'
          : 'badge-warn';
      const statusLabel =
        d.status === 'approved_demo_only'
          ? 'Approved (Demo Only — Not Sent)'
          : d.status === 'rejected'
          ? 'Rejected'
          : 'Draft — Awaiting Approval';
      return `
        <div class="item-card" data-reminder-id="${escapeHtml(d.id)}">
          <div class="item-card-head">
            <strong>${escapeHtml(d.customer_name)} &middot; ${formatIDR(d.amount)}</strong>
            <span class="badge ${badgeClass}">${escapeHtml(statusLabel)}</span>
          </div>
          <p class="muted small" style="margin:4px 0 8px;">
            Oldest unpaid: ${escapeHtml(d.oldest_debt_date)} (${d.days_overdue} days ago) &middot; Sources: ${escapeHtml((d.source_ids || []).join(', '))}
          </p>
          <label class="field-label">Indonesian draft (editable)</label>
          <textarea class="rem-msg-id" rows="3">${escapeHtml(d.message_id)}</textarea>
          <p class="muted small" style="margin:6px 0 8px;"><strong>English translation:</strong> ${escapeHtml(d.message_en)}</p>
          ${d.decision_note ? `<p class="small" style="margin:0 0 8px;"><em>${escapeHtml(d.decision_note)}</em></p>` : ''}
          <div class="actions">
            <button class="btn btn-success btn-sm" type="button" data-rem-action="approve" data-rem-id="${escapeHtml(d.id)}">Approve (Demo Only)</button>
            <button class="btn btn-ghost btn-sm" type="button" data-rem-action="edit" data-rem-id="${escapeHtml(d.id)}">Save Edit</button>
            <button class="btn btn-danger btn-sm" type="button" data-rem-action="reject" data-rem-id="${escapeHtml(d.id)}">Reject</button>
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('button[data-rem-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.remId;
      const action = btn.dataset.remAction;
      const card = container.querySelector(`[data-reminder-id="${CSS.escape(id)}"]`);
      const message_id = card.querySelector('.rem-msg-id').value;
      btn.disabled = true;
      try {
        await api(`/api/reminders/${encodeURIComponent(id)}/decision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, message_id }),
        });
        await loadState();
      } catch (err) {
        alert(err.message);
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function renderLedgerTables(data) {
  $('tab-tx').innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>ID</th><th>Date</th><th>Type</th><th>Customer</th><th>Item</th><th>Total</th><th>Paid</th><th>Debt</th><th>Source Text</th></tr>
        </thead>
        <tbody>
          ${data.transactions
            .map(
              (tx) => `
            <tr>
              <td><code>${escapeHtml(tx.id)}</code></td>
              <td>${escapeHtml(String(tx.created_at).slice(0, 10))}</td>
              <td><span class="badge">${escapeHtml(tx.type)}</span></td>
              <td>${escapeHtml(tx.customer_name || '—')}</td>
              <td>${escapeHtml(tx.item)}</td>
              <td>${formatIDR(tx.total_amount)}</td>
              <td>${formatIDR(tx.paid_amount)}</td>
              <td>${tx.debt_amount > 0 ? `<strong>${formatIDR(tx.debt_amount)}</strong>` : 'Rp 0'}</td>
              <td class="small muted">${escapeHtml(tx.source_text)}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  $('tab-debts').innerHTML = data.debts.length
    ? `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Customer</th><th>Outstanding</th><th>Oldest Unpaid</th><th>Days Overdue</th><th>Sources</th></tr></thead>
          <tbody>
            ${data.debts
              .map(
                (d) => `
              <tr>
                <td><strong>${escapeHtml(d.customer_name)}</strong><br/><span class="small muted">${escapeHtml(d.note || '')}</span></td>
                <td><strong>${formatIDR(d.outstanding_amount)}</strong></td>
                <td>${escapeHtml(String(d.oldest_debt_date || '').slice(0, 10))}</td>
                <td>${d.days_overdue}d ${d.older_than_week ? '<span class="badge badge-warn">&gt; 7 days</span>' : ''}</td>
                <td><code>${escapeHtml((d.source_ids || []).join(', '))}</code></td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    : '<p class="empty-state">No unpaid customer debts.</p>';

  $('tab-stock').innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Product</th><th>English</th><th>Stock</th><th>Threshold</th><th>Unit Price</th><th>Status</th></tr></thead>
        <tbody>
          ${data.products
            .map((p) => {
              const isLow = p.stock_quantity <= p.low_stock_threshold;
              return `
              <tr>
                <td><strong>${escapeHtml(p.name)}</strong></td>
                <td>${escapeHtml(p.english_name)}</td>
                <td><strong>${p.stock_quantity} ${escapeHtml(p.unit)}</strong></td>
                <td>${p.low_stock_threshold} ${escapeHtml(p.unit)}</td>
                <td>${formatIDR(p.unit_price)}</td>
                <td><span class="badge ${isLow ? 'badge-warn' : 'badge-ok'}">${isLow ? 'Low Stock' : 'OK'}</span></td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadState(refresh = false) {
  try {
    const data = await api(`/api/state${refresh ? '?refresh=1' : ''}`);
    renderState(data);
  } catch (err) {
    showAlert($('tx-status'), `Failed to load state: ${err.message}`, 'error');
  }
}

async function runExtract(overrides = {}) {
  const text = $('tx-input').value.trim();
  state.lastText = text;
  hideAlert($('tx-status'));
  $('clarification-card').classList.add('hidden');
  $('confirm-card').classList.add('hidden');
  state.currentProposal = null;

  if (!text) {
    showAlert($('tx-status'), 'Please speak or enter a transaction first.', 'warn');
    return;
  }

  $('btn-extract').disabled = true;
  try {
    const res = await api('/api/transactions/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, ...overrides }),
    });

    if (res.status === 'needs_clarification') {
      $('clarification-question').textContent = res.question;
      const candBox = $('clarification-candidates');
      candBox.innerHTML = '';
      if (Array.isArray(res.candidates) && res.candidates.length > 0) {
        for (const c of res.candidates) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'chip';
          b.textContent = c.note ? `${c.name} (${c.note})` : c.name;
          b.addEventListener('click', () => runExtract({ customerIdOverride: c.id }));
          candBox.appendChild(b);
        }
      }
      if (res.reason === 'missing_amount') {
        $('clarification-amount-box').classList.remove('hidden');
      } else {
        $('clarification-amount-box').classList.add('hidden');
      }
      $('clarification-card').classList.remove('hidden');
      return;
    }

    const p = res.proposal;
    state.currentProposal = p;
    $('confirm-type').textContent = p.type.replace('_', ' ');
    $('confirm-details').innerHTML = `
      <div><dt>Customer</dt><dd>${escapeHtml(p.customer_name || 'Shop inventory (no customer)')}</dd></div>
      <div><dt>Item / Quantity</dt><dd>${escapeHtml(p.item)}</dd></div>
      <div><dt>Total Amount</dt><dd>${formatIDR(p.total_amount)}</dd></div>
      <div><dt>Paid Amount</dt><dd>${formatIDR(p.paid_amount)}</dd></div>
      <div><dt>New Debt Amount</dt><dd>${p.debt_amount > 0 ? formatIDR(p.debt_amount) : 'Rp 0'}</dd></div>
      <div><dt>Note</dt><dd>${escapeHtml(p.note || '—')}</dd></div>
    `;
    $('confirm-source').textContent = p.source_text;
    $('confirm-calc').textContent = p.calculation_note || '';
    $('confirm-card').classList.remove('hidden');
  } catch (err) {
    showAlert($('tx-status'), err.message, 'error');
  } finally {
    $('btn-extract').disabled = false;
  }
}

async function confirmAndSave() {
  if (!state.currentProposal) return;
  $('btn-confirm-save').disabled = true;
  try {
    const res = await api('/api/transactions/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposal: state.currentProposal }),
    });
    $('confirm-card').classList.add('hidden');
    state.currentProposal = null;
    $('tx-input').value = '';
    const syncNote = res.pinecone_sync?.usedPinecone
      ? 'Memory synced to Pinecone.'
      : `Saved locally (Pinecone fallback: ${res.pinecone_sync?.error || 'unavailable'}).`;
    showAlert($('tx-status'), `Saved ${res.transaction.id} to deterministic ledger. ${syncNote}`, 'ok');
    await loadState();
  } catch (err) {
    showAlert($('tx-status'), `Save failed: ${err.message}`, 'error');
  } finally {
    $('btn-confirm-save').disabled = false;
  }
}

async function runMemoryQuery() {
  const question = $('memory-input').value.trim();
  const statusEl = $('memory-status');
  const resultEl = $('memory-result');
  hideAlert(statusEl);
  if (!question) {
    showAlert(statusEl, 'Please enter a question about debts, stock, or customers.', 'warn');
    return;
  }
  $('btn-query').disabled = true;
  resultEl.innerHTML = '<p class="muted small">Checking local deterministic ledger &amp; Pinecone memory...</p>';
  try {
    const res = await api('/api/memory/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });

    const pcBadge = res.pinecone?.usedPinecone
      ? `<span class="badge badge-ok">Pinecone recall: ${res.pinecone.hits.length} hit(s)</span>`
      : `<span class="badge badge-warn">Local ledger only (${escapeHtml(res.pinecone?.error || 'Pinecone unavailable')})</span>`;

    const rowsHtml = (res.rows || [])
      .map((r) => {
        if (r.type === 'debt') {
          return `<div class="item-card"><div class="item-card-head"><strong>${escapeHtml(r.title)}</strong><span><strong>${escapeHtml(r.amount_formatted)}</strong></span></div><p class="small muted" style="margin:4px 0 0;">Oldest unpaid: ${escapeHtml(r.date)} (${r.days_overdue} days ago${r.older_than_week ? ' — &gt;7 days' : ''}) &middot; Sources: <code>${escapeHtml((r.source_ids || []).join(', '))}</code></p></div>`;
        }
        if (r.type === 'stock') {
          return `<div class="item-card"><div class="item-card-head"><strong>${escapeHtml(r.title)}</strong><span class="badge ${r.is_low ? 'badge-warn' : 'badge-ok'}">${r.quantity} ${escapeHtml(r.unit)} left</span></div><p class="small muted" style="margin:4px 0 0;">${escapeHtml(r.english_name)} &middot; Threshold: ${r.threshold} ${escapeHtml(r.unit)} &middot; Price: ${escapeHtml(r.unit_price_formatted)}</p></div>`;
        }
        return `<div class="item-card"><strong>${escapeHtml(r.title)}</strong><p class="small muted" style="margin:4px 0 0;">${escapeHtml(r.date)} &middot; ${escapeHtml(r.amount_formatted || '')}</p></div>`;
      })
      .join('');

    const sourcesHtml = (res.sources || []).length
      ? `<ul class="source-list">${res.sources
          .map(
            (s) =>
              `<li><code>${escapeHtml(s.id)}</code> (${escapeHtml(s.date)}): ${escapeHtml(s.summary)} — <em>"${escapeHtml(s.source_text)}"</em></li>`
          )
          .join('')}</ul>`
      : '';

    resultEl.innerHTML = `
      <div class="item-card">
        <div class="item-card-head" style="margin-bottom:6px;">
          <strong>Answer</strong>
          ${pcBadge}
        </div>
        <p style="margin:0 0 8px;">${escapeHtml(res.answer)}</p>
        <div class="stack">${rowsHtml}</div>
        ${sourcesHtml ? `<div style="margin-top:8px;"><span class="source-label">Source records cited</span>${sourcesHtml}</div>` : ''}
      </div>
    `;
  } catch (err) {
    showAlert(statusEl, err.message, 'error');
    resultEl.innerHTML = '';
  } finally {
    $('btn-query').disabled = false;
  }
}

async function runClosing() {
  const statusEl = $('closing-status');
  const resultEl = $('closing-result');
  hideAlert(statusEl);
  $('btn-close-day').disabled = true;
  resultEl.innerHTML = '<p class="muted small">Computing totals, uploading report to Box, and preparing Deepgram spoken summary...</p>';
  try {
    const res = await api('/api/closing/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    const boxHtml = res.box?.ok
      ? `<span class="badge badge-ok">Box saved</span> <a href="${escapeHtml(res.box.box_url)}" target="_blank" rel="noopener">${escapeHtml(res.box.file_name)}</a> (folder: <code>${escapeHtml(res.box.folder_name)}</code>, ID: <code>${escapeHtml(res.box.file_id)}</code>)`
      : `<span class="badge badge-warn">Box fallback</span> ${escapeHtml(res.box?.error || 'Saved locally only')}`;

    const audioHtml = res.tts?.ok
      ? `<audio controls src="data:${escapeHtml(res.tts.mimeType)};base64,${res.tts.audioBase64}"></audio><p class="small muted" style="margin:4px 0 0;">Audio source: ${res.tts.cached ? 'Cached Deepgram WAV (Rp 0 extra)' : 'Deepgram Aura-2 TTS'}</p>`
      : `<p class="small alert alert-warn" style="margin:8px 0 0;">Text fallback active: ${escapeHtml(res.tts?.error || 'TTS unavailable')}</p>`;

    resultEl.innerHTML = `
      <div class="item-card">
        <div class="detail-grid">
          <div><dt>Cash received</dt><dd>${formatIDR(res.summary.cash_received)}</dd></div>
          <div><dt>New credit</dt><dd>${formatIDR(res.summary.new_credit)}</dd></div>
          <div><dt>Payments received</dt><dd>${formatIDR(res.summary.payments_received)}</dd></div>
          <div><dt>Unresolved debt</dt><dd>${formatIDR(res.summary.total_unresolved_debt)}</dd></div>
        </div>
        <p class="small" style="margin:6px 0;">${boxHtml}</p>
        <p class="small" style="margin:6px 0;"><strong>Spoken summary:</strong> ${escapeHtml(res.spoken_text)}</p>
        ${audioHtml}
      </div>
    `;
    await loadState();
  } catch (err) {
    showAlert(statusEl, err.message, 'error');
    resultEl.innerHTML = '';
  } finally {
    $('btn-close-day').disabled = false;
  }
}

async function toggleRecording() {
  const btn = $('btn-record');
  const label = $('record-label');
  const timer = $('record-timer');
  const micErr = $('mic-error');
  hideAlert(micErr);

  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    state.mediaRecorder.stop();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    showAlert(micErr, 'Microphone recording is not supported in this browser. Please use the text input below.', 'warn');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.audioChunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
      ? 'audio/webm'
      : '';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    state.mediaRecorder = recorder;
    state.recordSeconds = 0;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) state.audioChunks.push(e.data);
    };

    recorder.onstop = async () => {
      clearInterval(state.recordInterval);
      stream.getTracks().forEach((t) => t.stop());
      btn.classList.remove('recording');
      label.textContent = 'Hold or Tap to Speak (max 25s)';
      timer.textContent = 'Transcribing via Deepgram...';

      const blob = new Blob(state.audioChunks, { type: recorder.mimeType || 'audio/webm' });
      try {
        const res = await fetch('/api/voice/transcribe', {
          method: 'POST',
          headers: {
            'Content-Type': blob.type || 'audio/webm',
            ...simFailHeaders(),
          },
          body: blob,
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showAlert(micErr, `${data.error || 'Voice transcription failed'}. You can type or edit the text directly below.`, 'warn');
          timer.textContent = '';
          return;
        }
        $('tx-input').value = data.transcript;
        timer.textContent = data.transcript ? 'Transcript ready — review then click Extract.' : 'No speech detected. Try again or type below.';
        if (data.transcript) {
          await runExtract();
        }
      } catch (err) {
        showAlert(micErr, `Voice upload error: ${err.message}. Use text input below.`, 'warn');
        timer.textContent = '';
      }
    };

    recorder.start();
    btn.classList.add('recording');
    label.textContent = 'Stop Recording';
    timer.textContent = `0s / ${MAX_RECORD_SECONDS}s`;
    state.recordInterval = setInterval(() => {
      state.recordSeconds += 1;
      timer.textContent = `${state.recordSeconds}s / ${MAX_RECORD_SECONDS}s`;
      if (state.recordSeconds >= MAX_RECORD_SECONDS && recorder.state === 'recording') {
        recorder.stop();
      }
    }, 1000);
  } catch (err) {
    showAlert(micErr, `Microphone permission denied or unavailable (${err.message}). Use text fallback below.`, 'warn');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadState();

  $('btn-record').addEventListener('click', toggleRecording);
  $('btn-extract').addEventListener('click', () => runExtract());
  $('btn-confirm-save').addEventListener('click', confirmAndSave);
  $('btn-cancel-confirm').addEventListener('click', () => {
    $('confirm-card').classList.add('hidden');
    state.currentProposal = null;
  });
  $('btn-clear-tx').addEventListener('click', () => {
    $('tx-input').value = '';
    $('clarification-card').classList.add('hidden');
    $('confirm-card').classList.add('hidden');
    hideAlert($('tx-status'));
  });
  $('btn-apply-amount').addEventListener('click', () => {
    const val = Number($('clarification-amount').value);
    if (val > 0) runExtract({ amountOverride: val });
  });

  document.querySelectorAll('button[data-tx]').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('tx-input').value = chip.dataset.tx;
      runExtract();
    });
  });

  $('btn-query').addEventListener('click', runMemoryQuery);
  $('memory-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runMemoryQuery();
  });
  document.querySelectorAll('button[data-q]').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('memory-input').value = chip.dataset.q;
      runMemoryQuery();
    });
  });

  $('btn-close-day').addEventListener('click', runClosing);

  $('btn-draft-reminder').addEventListener('click', async () => {
    const customerId = $('debtor-select').value;
    $('btn-draft-reminder').disabled = true;
    try {
      await api('/api/reminders/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId }),
      });
      await loadState();
    } catch (err) {
      alert(err.message);
    } finally {
      $('btn-draft-reminder').disabled = false;
    }
  });

  $('btn-refresh').addEventListener('click', () => loadState(true));
  $('btn-reset-demo').addEventListener('click', async () => {
    if (!confirm('Reset all synthetic demo data back to the initial state?')) return;
    $('btn-reset-demo').disabled = true;
    try {
      const res = await api('/api/demo/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      renderState(res.state);
      const pc = res.pinecone_sync?.usedPinecone
        ? `Pinecone synced (${res.pinecone_sync.upserted} notes).`
        : `Pinecone fallback: ${res.pinecone_sync?.error || 'skipped'}`;
      showAlert($('tx-status'), `Demo data reset. ${pc}`, 'ok');
    } catch (err) {
      showAlert($('tx-status'), `Reset failed: ${err.message}`, 'error');
    } finally {
      $('btn-reset-demo').disabled = false;
    }
  });

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
      tab.classList.add('active');
      $(`tab-${tab.dataset.tab}`).classList.remove('hidden');
    });
  });
});
