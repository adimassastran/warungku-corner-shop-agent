const state = {
  data: null,
  currentProposal: null,
  currentStep: 1,
  visitedSteps: new Set([1]),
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

function setStep(stepNum, { scroll = false } = {}) {
  state.currentStep = stepNum;
  state.visitedSteps.add(stepNum);

  document.querySelectorAll('#stepper .step-btn').forEach((btn) => {
    const n = Number(btn.dataset.step);
    const dot = btn.querySelector('.step-dot');
    btn.classList.toggle('is-current', n === stepNum);
    btn.classList.toggle('is-visited', n !== stepNum && state.visitedSteps.has(n));
    if (n === stepNum) {
      btn.setAttribute('aria-current', 'step');
      dot.textContent = String(n);
    } else if (state.visitedSteps.has(n)) {
      btn.removeAttribute('aria-current');
      dot.textContent = '✓';
    } else {
      btn.removeAttribute('aria-current');
      dot.textContent = String(n);
    }
  });

  ['section-step-1', 'confirm-card', 'section-step-3', 'section-step-4', 'section-step-5'].forEach((id, idx) => {
    const el = $(id);
    if (el) el.classList.toggle('is-active-step', idx + 1 === stepNum);
  });

  if (scroll) {
    const targetMap = {
      1: 'section-step-1',
      2: $('confirm-card').classList.contains('hidden') ? 'clarification-card' : 'confirm-card',
      3: 'section-step-3',
      4: 'section-step-4',
      5: 'section-step-5',
    };
    const target = $(targetMap[stepNum]);
    if (target && !target.classList.contains('hidden')) {
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }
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

function renderConnectorBadges(connectors) {
  const html = ['deepgram', 'pinecone', 'box']
    .map((key) => {
      const c = connectors[key];
      const label = key.charAt(0).toUpperCase() + key.slice(1);
      return `<span class="badge ${c.connected ? 'badge-connected' : 'badge-warn'}" title="${escapeHtml(c.error || 'Connected via Sprites gateway')}">${escapeHtml(label)} &middot; ${c.connected ? 'Connected' : 'Fallback'}</span>`;
    })
    .join('');
  $('header-connector-badges').innerHTML = html;
  $('connector-badges').innerHTML = html;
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

  renderConnectorBadges(data.connectors);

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
          `<option value="${escapeHtml(d.customer_id)}">${escapeHtml(d.customer_name)} — ${formatIDR(d.outstanding_amount)} (${d.days_overdue}d ago${d.older_than_week ? ', overdue' : ''})</option>`
      )
      .join('');
  }

  renderReminders(data.reminder_drafts || []);
  renderLedgerStrip(data);
}

function renderReminders(drafts) {
  const container = $('reminder-list');
  if (!drafts.length) {
    container.innerHTML = '<p class="empty-state">No reminder draft yet. Select a customer and click <strong>Draft reminder</strong>.</p>';
    return;
  }

  container.innerHTML = drafts
    .map((d) => {
      const badgeClass =
        d.status === 'approved_demo_only'
          ? 'badge-success'
          : d.status === 'rejected'
          ? 'badge-danger'
          : 'badge-warn';
      const statusLabel =
        d.status === 'approved_demo_only'
          ? 'Approved for demo — still not sent'
          : d.status === 'rejected'
          ? 'Rejected — not sent'
          : 'Draft — not sent';
      return `
        <article class="answer-card" data-reminder-id="${escapeHtml(d.id)}">
          <div class="answer-top">
            <span class="answer-name">${escapeHtml(d.customer_name)}</span>
            <span class="money money-md">${formatIDR(d.amount)}</span>
          </div>
          <p class="answer-meta" style="margin-bottom:8px;">
            <span class="badge ${badgeClass}">${escapeHtml(statusLabel)}</span>
            &nbsp;Oldest unpaid: ${escapeHtml(d.oldest_debt_date)} (${d.days_overdue}d ago) &middot; Sources: <code>${escapeHtml((d.source_ids || []).join(', '))}</code>
          </p>
          <label class="field-label" for="rem-text-${escapeHtml(d.id)}">Indonesian draft (editable)</label>
          <textarea id="rem-text-${escapeHtml(d.id)}" class="rem-msg-id" rows="3">${escapeHtml(d.message_id)}</textarea>
          <p class="muted small" style="margin:8px 0;"><strong>English translation:</strong> ${escapeHtml(d.message_en)}</p>
          ${d.decision_note ? `<p class="small" style="margin:0 0 8px;"><em>${escapeHtml(d.decision_note)}</em></p>` : ''}
          <div class="actions">
            <button class="btn btn-primary btn-sm" type="button" data-rem-action="approve" data-rem-id="${escapeHtml(d.id)}">Approve draft</button>
            <button class="btn btn-secondary btn-sm" type="button" data-rem-action="edit" data-rem-id="${escapeHtml(d.id)}">Edit</button>
            <button class="btn btn-danger-quiet btn-sm" type="button" data-rem-action="reject" data-rem-id="${escapeHtml(d.id)}">Reject</button>
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('button[data-rem-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.remId;
      const action = btn.dataset.remAction;
      const card = container.querySelector(`[data-reminder-id="${CSS.escape(id)}"]`);
      const message_id = card.querySelector('.rem-msg-id').value;
      const statusEl = $('reminder-status');
      hideAlert(statusEl);
      btn.disabled = true;
      try {
        await api(`/api/reminders/${encodeURIComponent(id)}/decision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, message_id }),
        });
        setStep(5);
        await loadState();
        if (action === 'approve') {
          showAlert(statusEl, 'Approved for demo — still not sent. No WhatsApp, SMS, or email left this app.', 'ok');
        } else if (action === 'reject') {
          showAlert(statusEl, 'Draft rejected — not sent.', 'warn');
        } else {
          showAlert(statusEl, 'Draft updated — still waiting for your approval.', 'info');
        }
      } catch (err) {
        showAlert(statusEl, err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function renderLedgerStrip(data) {
  $('tab-tx').innerHTML = `
    <ul class="ledger-rows">
      ${data.transactions
        .slice(0, 8)
        .map((tx) => {
          const isDebt = tx.debt_amount > 0;
          const isStock = tx.type === 'stock_addition';
          const badge = isStock
            ? '<span class="badge badge-info">Restock</span>'
            : isDebt
            ? `<span class="badge badge-warn">Debt ${formatIDR(tx.debt_amount)}</span>`
            : `<span class="badge badge-success">Paid ${formatIDR(tx.paid_amount)}</span>`;
          return `
            <li class="ledger-row">
              <div class="ledger-row-main">
                <span class="ledger-row-title"><code>${escapeHtml(tx.id)}</code> &middot; ${escapeHtml(tx.customer_name || 'Shop stock')}</span>
                <span class="ledger-row-sub">${escapeHtml(tx.item)}</span>
              </div>
              <div class="ledger-row-right">
                ${badge}
                <span class="ledger-row-sub">${escapeHtml(String(tx.created_at).slice(0, 10))}</span>
              </div>
            </li>`;
        })
        .join('')}
    </ul>
  `;

  $('tab-debts').innerHTML = data.debts.length
    ? `
      <ul class="ledger-rows">
        ${data.debts
          .map(
            (d) => `
          <li class="ledger-row">
            <div class="ledger-row-main">
              <span class="ledger-row-title">${escapeHtml(d.customer_name)}</span>
              <span class="ledger-row-sub">${escapeHtml(String(d.oldest_debt_date || '').slice(0, 10))} (${d.days_overdue}d ago) &middot; <code>${escapeHtml((d.source_ids || []).join(', '))}</code></span>
            </div>
            <div class="ledger-row-right">
              <span class="money money-md ${d.older_than_week ? 'money-danger' : 'money-debt'}">${formatIDR(d.outstanding_amount)}</span>
              <span class="ledger-row-sub">${d.older_than_week ? 'Overdue > 7d' : 'Unpaid'}</span>
            </div>
          </li>`
          )
          .join('')}
      </ul>`
    : '<p class="empty-state">No unpaid customer debts.</p>';

  $('tab-stock').innerHTML = `
    <ul class="ledger-rows">
      ${data.products
        .map((p) => {
          const isLow = p.stock_quantity <= p.low_stock_threshold;
          return `
            <li class="ledger-row">
              <div class="ledger-row-main">
                <span class="ledger-row-title">${escapeHtml(p.name)}</span>
                <span class="ledger-row-sub">${escapeHtml(p.english_name)} &middot; ${formatIDR(p.unit_price)}/${escapeHtml(p.unit)}</span>
              </div>
              <div class="ledger-row-right">
                <span class="badge ${isLow ? 'badge-warn' : 'badge-success'}">${p.stock_quantity} ${escapeHtml(p.unit)} ${isLow ? 'Low' : 'OK'}</span>
              </div>
            </li>`;
        })
        .join('')}
    </ul>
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
  hideAlert($('tx-status'));
  $('clarification-card').classList.add('hidden');
  $('confirm-card').classList.add('hidden');
  state.currentProposal = null;

  if (!text) {
    showAlert($('tx-status'), 'Speak or enter a transaction first, then tap Review transaction.', 'warn');
    return;
  }

  $('btn-extract').disabled = true;
  $('btn-extract').textContent = 'Reviewing...';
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
          b.className = 'btn btn-secondary btn-sm';
          b.textContent = c.note ? `${c.name} (${c.note})` : c.name;
          b.addEventListener('click', () => runExtract({ customerIdOverride: c.id }));
          candBox.appendChild(b);
        }
      }
      $('clarification-amount-box').classList.toggle('hidden', res.reason !== 'missing_amount');
      $('clarification-card').classList.remove('hidden');
      setStep(2, { scroll: true });
      return;
    }

    const p = res.proposal;
    state.currentProposal = p;
    $('confirm-type').textContent = p.type.replace('_', ' ');

    const hasDebt = p.debt_amount > 0;
    $('confirm-money').innerHTML = hasDebt
      ? `
        <div class="money-tile money-tile-primary">
          <span class="money-tile-label">Remaining debt</span>
          <span class="money money-xl money-debt">${formatIDR(p.debt_amount)}</span>
        </div>
        <div class="money-tile">
          <span class="money-tile-label">Total</span>
          <span class="money money-lg">${formatIDR(p.total_amount)}</span>
        </div>
        <div class="money-tile">
          <span class="money-tile-label">Paid</span>
          <span class="money money-lg money-ok">${formatIDR(p.paid_amount)}</span>
        </div>
      `
      : `
        <div class="money-tile">
          <span class="money-tile-label">Total</span>
          <span class="money money-lg">${formatIDR(p.total_amount)}</span>
        </div>
        <div class="money-tile">
          <span class="money-tile-label">Paid</span>
          <span class="money money-lg money-ok">${formatIDR(p.paid_amount)}</span>
        </div>
      `;

    $('confirm-meta').innerHTML = `
      <div><dt>Customer</dt><dd>${escapeHtml(p.customer_name || 'Shop stock')}</dd></div>
      <div><dt>Item &amp; quantity</dt><dd>${escapeHtml(p.item)}</dd></div>
      <div><dt>Effect</dt><dd>${escapeHtml(p.note || 'Updates local ledger on confirm.')}</dd></div>
    `;
    $('confirm-source').textContent = p.source_text;
    $('confirm-calc').textContent = p.calculation_note || '';
    $('confirm-card').classList.remove('hidden');
    setStep(2, { scroll: true });
    $('confirm-card').focus({ preventScroll: true });
  } catch (err) {
    showAlert($('tx-status'), err.message, 'error');
  } finally {
    $('btn-extract').disabled = false;
    $('btn-extract').textContent = 'Review transaction';
  }
}

async function confirmAndSave() {
  if (!state.currentProposal) return;
  $('btn-confirm-save').disabled = true;
  $('btn-confirm-save').textContent = 'Saving...';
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
      ? 'Synced to Pinecone memory.'
      : 'Saved locally (Pinecone fallback active).';
    showAlert($('tx-status'), `Saved ${res.transaction.id} to local ledger. ${syncNote}`, 'ok');
    state.visitedSteps.add(2);
    setStep(3);
    await loadState();
  } catch (err) {
    showAlert($('tx-status'), `Save failed: ${err.message}`, 'error');
  } finally {
    $('btn-confirm-save').disabled = false;
    $('btn-confirm-save').textContent = 'Confirm and save';
  }
}

async function runMemoryQuery() {
  const question = $('memory-input').value.trim();
  const statusEl = $('memory-status');
  const resultEl = $('memory-result');
  hideAlert(statusEl);
  if (!question) {
    showAlert(statusEl, 'Enter a question about overdue debts, stock, or a customer.', 'warn');
    return;
  }
  $('btn-query').disabled = true;
  $('btn-query').textContent = 'Checking...';
  resultEl.innerHTML = '<p class="empty-state">Checking local ledger and Pinecone memory...</p>';
  try {
    const res = await api('/api/memory/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });

    const pcBadge = res.pinecone?.usedPinecone
      ? `<span class="badge badge-connected">Pinecone &middot; ${res.pinecone.hits.length} recall hit(s)</span>`
      : `<span class="badge badge-warn">Local ledger fallback</span>`;

    const cardsHtml = (res.rows || [])
      .map((r) => {
        if (r.type === 'debt') {
          return `
            <article class="answer-card ${r.older_than_week ? 'is-overdue' : ''}">
              <div class="answer-top">
                <span class="answer-name">${escapeHtml(r.title)}</span>
                <span class="money money-lg ${r.older_than_week ? 'money-danger' : 'money-debt'}">${escapeHtml(r.amount_formatted)}</span>
              </div>
              <p class="answer-meta">
                ${r.older_than_week ? '<span class="badge badge-danger">Overdue &gt; 7 days</span>' : '<span class="badge badge-warn">Unpaid</span>'}
                &nbsp;${r.days_overdue} days ago (${escapeHtml(r.date)}) &middot; Source: <code>${escapeHtml((r.source_ids || []).join(', '))}</code>
              </p>
            </article>`;
        }
        if (r.type === 'stock') {
          return `
            <article class="answer-card">
              <div class="answer-top">
                <span class="answer-name">${escapeHtml(r.title)}</span>
                <span class="badge ${r.is_low ? 'badge-warn' : 'badge-success'}">${r.quantity} ${escapeHtml(r.unit)} left</span>
              </div>
              <p class="answer-meta">${escapeHtml(r.english_name)} &middot; Threshold: ${r.threshold} ${escapeHtml(r.unit)} &middot; ${escapeHtml(r.unit_price_formatted)}</p>
            </article>`;
        }
        return `
          <article class="answer-card">
            <div class="answer-top">
              <span class="answer-name">${escapeHtml(r.title)}</span>
              <span class="badge badge-info">${escapeHtml(r.date)}</span>
            </div>
            <p class="answer-meta">${escapeHtml(r.amount_formatted || '')}</p>
          </article>`;
      })
      .join('');

    const sourcesHtml = (res.sources || []).length
      ? `<ul class="source-list">${res.sources
          .map((s) => `<li><code>${escapeHtml(s.id)}</code> (${escapeHtml(s.date)}): <em>“${escapeHtml(s.source_text)}”</em></li>`)
          .join('')}</ul>`
      : '';

    resultEl.innerHTML = `
      <div class="answer-card">
        <div class="answer-top" style="margin-bottom:8px;">
          <strong>Summary</strong>
          ${pcBadge}
        </div>
        <p style="margin:0;">${escapeHtml(res.answer)}</p>
        ${sourcesHtml}
      </div>
      ${cardsHtml}
    `;
    setStep(3);
  } catch (err) {
    showAlert(statusEl, err.message, 'error');
    resultEl.innerHTML = '';
  } finally {
    $('btn-query').disabled = false;
    $('btn-query').textContent = 'Ask memory';
  }
}

async function runClosing() {
  const statusEl = $('closing-status');
  const resultEl = $('closing-result');
  hideAlert(statusEl);
  $('btn-close-day').disabled = true;
  $('btn-close-day').textContent = 'Closing day...';
  resultEl.innerHTML = '<p class="empty-state">Calculating totals, saving report to Box, and preparing spoken summary...</p>';
  try {
    const res = await api('/api/closing/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    const boxProof = res.box?.ok
      ? `
        <div class="box-proof">
          <span class="badge badge-connected">${res.box.reused ? 'Reused existing Box report' : 'Saved to Box'}</span>
          <p style="margin:8px 0 0;">
            Folder: <code>${escapeHtml(res.box.folder_name)}</code> &middot;
            <a href="${escapeHtml(res.box.box_url)}" target="_blank" rel="noopener">${escapeHtml(res.box.file_name)}</a>
          </p>
        </div>`
      : `<div class="alert alert-warn">Box fallback active: ${escapeHtml(res.box?.error || 'Saved locally only.')}</div>`;

    const audioHtml = res.tts?.ok
      ? `<audio controls src="data:${escapeHtml(res.tts.mimeType)};base64,${res.tts.audioBase64}"></audio><p class="muted small" style="margin:6px 0 0;">${res.tts.cached ? 'Cached Deepgram WAV (Rp 0 extra)' : 'Generated via Deepgram Aura-2 TTS'}</p>`
      : `<p class="alert alert-warn" style="margin:8px 0 0;">Text fallback active: ${escapeHtml(res.tts?.error || 'Audio unavailable.')}</p>`;

    resultEl.innerHTML = `
      <ul class="ruled-list">
        <li><span>Cash received today</span><strong class="money money-md money-ok">${formatIDR(res.summary.cash_received)}</strong></li>
        <li><span>New credit today</span><strong class="money money-md money-debt">${formatIDR(res.summary.new_credit)}</strong></li>
        <li><span>Payments received</span><strong class="money money-md">${formatIDR(res.summary.payments_received)}</strong></li>
        <li><span>Unresolved debt</span><strong class="money money-md money-danger">${formatIDR(res.summary.total_unresolved_debt)}</strong></li>
        <li><span>Low-stock items</span><strong>${res.summary.low_stock_items.length}</strong></li>
      </ul>
      ${boxProof}
      <div class="source-box">
        <span class="source-label">Spoken summary</span>
        <p style="margin:0;font-size:14px;">${escapeHtml(res.spoken_text)}</p>
        ${audioHtml}
      </div>
    `;
    setStep(4);
    await loadState();
  } catch (err) {
    showAlert(statusEl, err.message, 'error');
    resultEl.innerHTML = '';
  } finally {
    $('btn-close-day').disabled = false;
    $('btn-close-day').textContent = 'Close the day';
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
    showAlert(micErr, 'Microphone recording is not supported here. Type or edit the transaction below.', 'warn');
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
      btn.classList.remove('is-recording');
      label.textContent = 'Tap to speak (Indonesian)';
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
          showAlert(micErr, `${data.error || 'Voice transcription failed'}. Use the text fallback below.`, 'warn');
          timer.textContent = '';
          return;
        }
        $('tx-input').value = data.transcript;
        timer.textContent = data.transcript ? 'Transcript ready — review below.' : 'No speech detected. Try again or type below.';
        if (data.transcript) await runExtract();
      } catch (err) {
        showAlert(micErr, `Voice upload error: ${err.message}. Use the text fallback below.`, 'warn');
        timer.textContent = '';
      }
    };

    recorder.start();
    setStep(1);
    btn.classList.add('is-recording');
    label.textContent = 'Tap to stop recording';
    timer.textContent = `0s / ${MAX_RECORD_SECONDS}s`;
    state.recordInterval = setInterval(() => {
      state.recordSeconds += 1;
      timer.textContent = `${state.recordSeconds}s / ${MAX_RECORD_SECONDS}s`;
      if (state.recordSeconds >= MAX_RECORD_SECONDS && recorder.state === 'recording') {
        recorder.stop();
      }
    }, 1000);
  } catch (err) {
    showAlert(micErr, `Microphone permission denied or unavailable. Type or pick an example below.`, 'warn');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadState();

  document.querySelectorAll('#stepper .step-btn').forEach((btn) => {
    btn.addEventListener('click', () => setStep(Number(btn.dataset.step), { scroll: true }));
  });

  $('btn-record').addEventListener('click', toggleRecording);
  $('btn-extract').addEventListener('click', () => runExtract());
  $('btn-confirm-save').addEventListener('click', confirmAndSave);
  $('btn-edit-transcript').addEventListener('click', () => {
    $('confirm-card').classList.add('hidden');
    state.currentProposal = null;
    setStep(1, { scroll: true });
    $('tx-input').focus();
  });
  $('btn-cancel-confirm').addEventListener('click', () => {
    $('confirm-card').classList.add('hidden');
    state.currentProposal = null;
    showAlert($('tx-status'), 'Transaction rejected. Nothing was saved to the ledger.', 'warn');
    setStep(1);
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
    const statusEl = $('reminder-status');
    hideAlert(statusEl);
    $('btn-draft-reminder').disabled = true;
    $('btn-draft-reminder').textContent = 'Drafting...';
    try {
      await api('/api/reminders/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId }),
      });
      setStep(5);
      await loadState();
      showAlert(statusEl, 'Draft ready — not sent. Review, edit, approve, or reject below.', 'info');
    } catch (err) {
      showAlert(statusEl, err.message, 'error');
    } finally {
      $('btn-draft-reminder').disabled = false;
      $('btn-draft-reminder').textContent = 'Draft reminder';
    }
  });

  $('btn-refresh').addEventListener('click', () => loadState(true));
  $('btn-reset-demo').addEventListener('click', async () => {
    if (!confirm('Reset all synthetic demo data back to the clean baseline?')) return;
    $('btn-reset-demo').disabled = true;
    $('btn-reset-demo').textContent = 'Resetting...';
    try {
      const res = await api('/api/demo/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      renderState(res.state);
      $('confirm-card').classList.add('hidden');
      $('clarification-card').classList.add('hidden');
      $('memory-result').innerHTML = '<p class="empty-state">Tap a question above to inspect overdue debts, stock levels, or customer history with TX source IDs.</p>';
      $('closing-result').innerHTML = '<p class="empty-state">No closing report generated yet. Tap <strong>Close the day</strong> to save today’s report to Box.</p>';
      hideAlert($('reminder-status'));
      state.visitedSteps = new Set([1]);
      setStep(1);
      showAlert($('tx-status'), 'Demo data reset to clean baseline.', 'ok');
    } catch (err) {
      showAlert($('tx-status'), `Reset failed: ${err.message}`, 'error');
    } finally {
      $('btn-reset-demo').disabled = false;
      $('btn-reset-demo').textContent = 'Reset demo data';
    }
  });

  document.querySelectorAll('.tab-btn').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((t) => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');
      $(`tab-${tab.dataset.tab}`).classList.remove('hidden');
    });
  });
});
