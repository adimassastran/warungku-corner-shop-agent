const state = {
  data: null,
  currentProposal: null,
  activeView: 'home',
  mediaRecorder: null,
  audioChunks: [],
  recordInterval: null,
  recordSeconds: 0,
  deferredInstallPrompt: null,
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

function formatTodayIndonesian() {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date());
  } catch {
    return 'Hari ini';
  }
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
    throw new Error(data.error || `Permintaan gagal (HTTP ${res.status})`);
  }
  return data;
}

function switchView(viewName) {
  state.activeView = viewName;
  ['home', 'notes', 'debts', 'stock'].forEach((v) => {
    $(`view-${v}`).classList.toggle('hidden', v !== viewName);
  });
  document.querySelectorAll('.bottom-nav .nav-item').forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openVoiceSheet(focusText = false) {
  $('voice-sheet-backdrop').classList.remove('hidden');
  hideAlert($('mic-error'));
  if (focusText) {
    setTimeout(() => $('tx-input').focus(), 40);
  }
}

function closeVoiceSheet() {
  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    state.mediaRecorder.stop();
  }
  $('voice-sheet-backdrop').classList.add('hidden');
}

function renderConnectorStatus(connectors) {
  const map = [
    ['deepgram', 'pw-deepgram', 'Deepgram'],
    ['pinecone', 'pw-pinecone', 'Pinecone'],
    ['box', 'pw-box', 'Box'],
  ];

  const techBadges = [];
  for (const [key, domId, name] of map) {
    const c = connectors[key];
    const ok = Boolean(c?.connected);
    const item = $(domId);
    if (item) {
      const dot = item.querySelector('.status-dot');
      const stateText = item.querySelector('.pw-state');
      dot.classList.toggle('is-on', ok);
      dot.classList.toggle('is-warn', !ok);
      stateText.textContent = ok ? '· Terhubung' : '· Cadangan';
    }
    techBadges.push(
      `<span class="badge ${ok ? 'badge-connected' : 'badge-warn'}">${escapeHtml(name)} &middot; ${ok ? 'Connected' : 'Fallback'}</span>`
    );
  }
  $('connector-badges').innerHTML = techBadges.join('');
}

function iconForTx(tx) {
  if (tx.type === 'stock_addition') {
    return {
      cls: 'row-icon is-stock',
      svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg>',
    };
  }
  if (tx.debt_amount > 0) {
    return {
      cls: 'row-icon is-debt',
      svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    };
  }
  return {
    cls: 'row-icon',
    svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  };
}

function renderTxRows(transactions) {
  return transactions
    .map((tx) => {
      const icon = iconForTx(tx);
      const isDebt = tx.debt_amount > 0;
      const isStock = tx.type === 'stock_addition';
      const rightAmount = isStock ? `+${tx.quantity}` : formatIDR(isDebt ? tx.debt_amount : tx.paid_amount);
      const statusText = isStock ? 'Stok masuk' : isDebt ? 'Sisa utang' : tx.type === 'debt_payment' ? 'Bayar utang' : 'Lunas';
      const statusCls = isDebt ? 'is-debt' : 'is-ok';
      return `
        <li class="row-item">
          <span class="${icon.cls}" aria-hidden="true">${icon.svg}</span>
          <div class="row-body">
            <span class="row-title">${escapeHtml(tx.customer_name || 'Stok warung')}</span>
            <span class="row-sub">${escapeHtml(tx.item)}</span>
          </div>
          <div class="row-right">
            <span class="money money-md ${isDebt ? 'money-debt' : ''}">${escapeHtml(rightAmount)}</span>
            <span class="row-status ${statusCls}">${statusText}</span>
          </div>
        </li>`;
    })
    .join('');
}

function renderState(data) {
  state.data = data;
  $('shop-name').textContent = data.shop.name;
  $('today-date').textContent = `${formatTodayIndonesian()} · WarungKu`;
  $('proof-sprite').textContent = data.sprite_name;

  // Money anchor
  $('home-cash').textContent = formatIDR(data.summary.cash_received_today);
  const overdue = data.summary.overdue_week_count || 0;
  $('home-sub-summary').innerHTML = overdue > 0
    ? `Total utang ${formatIDR(data.summary.total_unresolved_debt)} &middot; <strong>${overdue} lewat seminggu</strong>`
    : `Total utang ${formatIDR(data.summary.total_unresolved_debt)} &middot; semua aman`;

  // Insight card
  const insightCard = $('home-insight-card');
  if (overdue > 0) {
    insightCard.classList.remove('hidden');
    $('home-insight-text').textContent =
      `${overdue} pelanggan utangnya lebih dari seminggu. Mau dibuatkan pengingat?`;
  } else {
    insightCard.classList.add('hidden');
  }

  // Recent rows
  $('home-recent-list').innerHTML = renderTxRows(data.transactions.slice(0, 3));
  $('notes-tx-list').innerHTML = renderTxRows(data.transactions.slice(0, 10));

  // Debts view
  $('debts-overdue-badge').textContent = `${overdue} > seminggu`;
  $('debts-list').innerHTML = data.debts.length
    ? data.debts
        .map(
          (d) => `
        <li class="row-item">
          <span class="row-icon ${d.older_than_week ? 'is-overdue' : 'is-debt'}" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          </span>
          <div class="row-body">
            <span class="row-title">${escapeHtml(d.customer_name)}</span>
            <span class="row-sub">${escapeHtml(String(d.oldest_debt_date || '').slice(0, 10))} (${d.days_overdue} hari) &middot; <code>${escapeHtml((d.source_ids || []).join(', '))}</code></span>
          </div>
          <div class="row-right">
            <span class="money money-md ${d.older_than_week ? 'money-danger' : 'money-debt'}">${formatIDR(d.outstanding_amount)}</span>
            <span class="row-status ${d.older_than_week ? 'is-overdue' : 'is-debt'}">${d.older_than_week ? 'Lewat 7 hari' : 'Belum lunas'}</span>
          </div>
        </li>`
        )
        .join('')
    : '<li class="empty-state">Tidak ada utang pelanggan saat ini.</li>';

  // Stock view
  $('stock-low-badge').textContent = `${data.summary.low_stock_count} menipis`;
  $('stock-list').innerHTML = data.products
    .map((p) => {
      const low = p.stock_quantity <= p.low_stock_threshold;
      return `
        <li class="row-item">
          <span class="row-icon ${low ? 'is-debt' : 'is-stock'}" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/></svg>
          </span>
          <div class="row-body">
            <span class="row-title">${escapeHtml(p.name)}</span>
            <span class="row-sub">${formatIDR(p.unit_price)}/${escapeHtml(p.unit)}</span>
          </div>
          <div class="row-right">
            <span class="money money-md ${low ? 'money-debt' : ''}">${p.stock_quantity} ${escapeHtml(p.unit)}</span>
            <span class="row-status ${low ? 'is-debt' : 'is-ok'}">${low ? 'Menipis' : 'Aman'}</span>
          </div>
        </li>`;
    })
    .join('');

  // Debtor select
  const select = $('debtor-select');
  if (data.debts.length === 0) {
    select.innerHTML = '<option value="">Tidak ada utang</option>';
    $('btn-draft-reminder').disabled = true;
  } else {
    $('btn-draft-reminder').disabled = false;
    select.innerHTML = data.debts
      .map(
        (d) =>
          `<option value="${escapeHtml(d.customer_id)}">${escapeHtml(d.customer_name)} — ${formatIDR(d.outstanding_amount)}</option>`
      )
      .join('');
  }

  renderReminders(data.reminder_drafts || []);
  renderConnectorStatus(data.connectors);
}

function renderReminders(drafts) {
  const container = $('reminder-list');
  if (!drafts.length) {
    container.innerHTML = '<p class="empty-state">Belum ada draf. Pilih pelanggan lalu tekan <strong>Buat draf</strong>.</p>';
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
          ? 'Disetujui untuk demo — tetap tidak dikirim'
          : d.status === 'rejected'
          ? 'Ditolak — tidak dikirim'
          : 'Draf — belum dikirim';
      return `
        <article class="source-box" data-reminder-id="${escapeHtml(d.id)}" style="background:var(--wk-surface-strong);">
          <div class="card-head" style="margin-bottom:6px;">
            <strong>${escapeHtml(d.customer_name)}</strong>
            <span class="money money-md">${formatIDR(d.amount)}</span>
          </div>
          <p style="margin:0 0 8px;">
            <span class="badge ${badgeClass}">${escapeHtml(statusLabel)}</span>
          </p>
          <label class="field-label" for="rem-text-${escapeHtml(d.id)}">Pesan sopan (bisa diubah)</label>
          <textarea id="rem-text-${escapeHtml(d.id)}" class="rem-msg-id" rows="3">${escapeHtml(d.message_id)}</textarea>
          <p class="muted small" style="margin:6px 0 8px;">${escapeHtml(d.message_en)}</p>
          <div class="actions">
            <button class="btn btn-primary btn-xs" type="button" data-rem-action="approve" data-rem-id="${escapeHtml(d.id)}">Setujui draf</button>
            <button class="btn btn-secondary btn-xs" type="button" data-rem-action="edit" data-rem-id="${escapeHtml(d.id)}">Ubah</button>
            <button class="btn btn-danger-quiet btn-xs" type="button" data-rem-action="reject" data-rem-id="${escapeHtml(d.id)}">Tolak</button>
          </div>
        </article>`;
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
        await loadState();
        if (action === 'approve') {
          showAlert(statusEl, 'Disetujui untuk demo — tetap tidak dikirim.', 'ok');
        } else if (action === 'reject') {
          showAlert(statusEl, 'Draf ditolak — tidak dikirim.', 'warn');
        } else {
          showAlert(statusEl, 'Draf diperbarui — masih menunggu persetujuan.', 'info');
        }
      } catch (err) {
        showAlert(statusEl, err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });
}

async function loadState(refresh = false) {
  try {
    const data = await api(`/api/state${refresh ? '?refresh=1' : ''}`);
    renderState(data);
  } catch (err) {
    showAlert($('tx-status'), `Gagal memuat buku: ${err.message}`, 'error');
  }
}

async function runExtract(overrides = {}) {
  const text = $('tx-input').value.trim();
  hideAlert($('tx-status'));
  $('clarification-card').classList.add('hidden');
  $('confirm-card').classList.add('hidden');
  state.currentProposal = null;

  if (!text) {
    showAlert($('tx-status'), 'Bicara atau tulis transaksi dulu.', 'warn');
    $('tx-input').focus();
    return;
  }

  $('btn-extract').disabled = true;
  $('btn-extract').textContent = 'Memeriksa...';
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
          b.className = 'btn btn-secondary btn-xs';
          b.textContent = c.note ? `${c.name} (${c.note})` : c.name;
          b.addEventListener('click', () => runExtract({ customerIdOverride: c.id }));
          candBox.appendChild(b);
        }
      }
      $('clarification-amount-box').classList.toggle('hidden', res.reason !== 'missing_amount');
      $('clarification-card').classList.remove('hidden');
      return;
    }

    const p = res.proposal;
    state.currentProposal = p;
    const typeLabels = { sale: 'PENJUALAN', debt_payment: 'BAYAR UTANG', stock_addition: 'STOK MASUK' };
    $('confirm-type').textContent = typeLabels[p.type] || p.type;

    const hasDebt = p.debt_amount > 0;
    $('confirm-money').innerHTML = hasDebt
      ? `
        <div class="money-tile money-tile-primary">
          <span class="money-tile-label">Sisa utang</span>
          <span class="money money-xl money-debt">${formatIDR(p.debt_amount)}</span>
        </div>
        <div class="money-tile">
          <span class="money-tile-label">Total</span>
          <span class="money money-lg">${formatIDR(p.total_amount)}</span>
        </div>
        <div class="money-tile">
          <span class="money-tile-label">Dibayar</span>
          <span class="money money-lg money-ok">${formatIDR(p.paid_amount)}</span>
        </div>`
      : `
        <div class="money-tile">
          <span class="money-tile-label">Total</span>
          <span class="money money-lg">${formatIDR(p.total_amount)}</span>
        </div>
        <div class="money-tile">
          <span class="money-tile-label">Dibayar</span>
          <span class="money money-lg money-ok">${formatIDR(p.paid_amount)}</span>
        </div>`;

    $('confirm-source').textContent = p.source_text;
    $('confirm-meta-line').textContent = `${p.customer_name || 'Stok warung'} · ${p.item}`;
    $('confirm-card').classList.remove('hidden');
    $('confirm-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    showAlert($('tx-status'), err.message, 'error');
  } finally {
    $('btn-extract').disabled = false;
    $('btn-extract').textContent = 'Periksa dulu';
  }
}

async function confirmAndSave() {
  if (!state.currentProposal) return;
  $('btn-confirm-save').disabled = true;
  $('btn-confirm-save').textContent = 'Menyimpan...';
  try {
    const res = await api('/api/transactions/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposal: state.currentProposal }),
    });
    $('confirm-card').classList.add('hidden');
    state.currentProposal = null;
    $('tx-input').value = '';
    showAlert($('tx-status'), `Tersimpan (${res.transaction.id}) ke buku catatan.`, 'ok');
    await loadState();
    setTimeout(() => closeVoiceSheet(), 900);
  } catch (err) {
    showAlert($('tx-status'), `Gagal menyimpan: ${err.message}`, 'error');
  } finally {
    $('btn-confirm-save').disabled = false;
    $('btn-confirm-save').textContent = 'Setuju & simpan';
  }
}

async function runMemoryQuery(preset = null) {
  if (preset !== null) $('memory-input').value = preset;
  const question = $('memory-input').value.trim();
  const statusEl = $('memory-status');
  const resultEl = $('memory-result');
  hideAlert(statusEl);
  if (!question) {
    showAlert(statusEl, 'Tulis pertanyaan tentang utang, stok, atau pelanggan.', 'warn');
    return;
  }
  $('btn-query').disabled = true;
  $('btn-query').textContent = '…';
  resultEl.innerHTML = '<p class="empty-state">Mencari di catatan warung…</p>';
  try {
    const res = await api('/api/memory/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });
    const rowsHtml = (res.rows || [])
      .map((r) => {
        if (r.type === 'debt') {
          return `
            <div class="source-box" style="background:var(--wk-surface-strong);border-left:4px solid ${r.older_than_week ? 'var(--wk-danger)' : 'var(--wk-accent)'};">
              <div class="card-head">
                <strong>${escapeHtml(r.title)}</strong>
                <span class="money money-md ${r.older_than_week ? 'money-danger' : 'money-debt'}">${escapeHtml(r.amount_formatted)}</span>
              </div>
              <p class="muted small" style="margin:4px 0 0;">${r.days_overdue} hari (${escapeHtml(r.date)}) &middot; <code>${escapeHtml((r.source_ids || []).join(', '))}</code></p>
            </div>`;
        }
        return `<div class="source-box"><strong>${escapeHtml(r.title)}</strong> — ${escapeHtml(r.amount_formatted || `${r.quantity ?? ''} ${r.unit ?? ''}`)}</div>`;
      })
      .join('');

    const srcHtml = (res.sources || []).length
      ? `<ul class="source-list">${res.sources
          .map((s) => `<li><code>${escapeHtml(s.id)}</code> (${escapeHtml(s.date)}): <em>“${escapeHtml(s.source_text)}”</em></li>`)
          .join('')}</ul>`
      : '';

    const pcNote = res.pinecone?.usedPinecone
      ? `Buku lokal + Pinecone (${res.pinecone.hits.length} hasil)`
      : 'Buku lokal (cadangan)';

    resultEl.innerHTML = `
      ${rowsHtml}
      <div class="source-box">
        <span class="source-label">${escapeHtml(pcNote)}</span>
        <p style="margin:0;">${escapeHtml(res.answer)}</p>
        ${srcHtml}
      </div>`;
  } catch (err) {
    showAlert(statusEl, err.message, 'error');
    resultEl.innerHTML = '';
  } finally {
    $('btn-query').disabled = false;
    $('btn-query').textContent = 'Tanya';
  }
}

async function runClosing() {
  switchView('notes');
  const statusEl = $('closing-status');
  const resultEl = $('closing-result');
  hideAlert(statusEl);
  $('btn-close-day').disabled = true;
  $('btn-close-day').textContent = 'Menyiapkan…';
  resultEl.innerHTML = '<p class="empty-state">Menghitung ringkasan &amp; menyimpan ke Box…</p>';
  try {
    const res = await api('/api/closing/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    const boxProof = res.box?.ok
      ? `<div class="box-proof"><span class="badge badge-connected">${res.box.reused ? 'Pakai laporan Box yang sama' : 'Tersimpan di Box'}</span><p style="margin:6px 0 0;"><code>${escapeHtml(res.box.folder_name)}</code> · <a href="${escapeHtml(res.box.box_url)}" target="_blank" rel="noopener">${escapeHtml(res.box.file_name)}</a></p></div>`
      : `<div class="alert alert-warn">Box sementara tidak terhubung. Ringkasan tetap tersimpan di buku lokal.</div>`;

    const audioHtml = res.tts?.ok
      ? `<audio controls src="data:${escapeHtml(res.tts.mimeType)};base64,${res.tts.audioBase64}"></audio><p class="muted small" style="margin:4px 0 0;">${res.tts.cached ? 'Suara dari cache lokal' : 'Ringkasan suara Deepgram'}</p>`
      : `<p class="muted small" style="margin:6px 0 0;">Ringkasan suara memakai teks cadangan.</p>`;

    resultEl.innerHTML = `
      <ul class="ruled-list">
        <li><span>Uang masuk</span><strong class="money money-md money-ok">${formatIDR(res.summary.cash_received)}</strong></li>
        <li><span>Utang baru</span><strong class="money money-md money-debt">${formatIDR(res.summary.new_credit)}</strong></li>
        <li><span>Pembayaran utang</span><strong class="money money-md">${formatIDR(res.summary.payments_received)}</strong></li>
        <li><span>Utang belum lunas</span><strong class="money money-md money-danger">${formatIDR(res.summary.total_unresolved_debt)}</strong></li>
        <li><span>Stok menipis</span><strong>${res.summary.low_stock_items.length} barang</strong></li>
      </ul>
      ${boxProof}
      <div class="source-box">
        <span class="source-label">Ringkasan suara</span>
        <p style="margin:0;">${escapeHtml(res.spoken_text)}</p>
        ${audioHtml}
      </div>`;
    await loadState();
    $('closing-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    showAlert(statusEl, err.message, 'error');
    resultEl.innerHTML = '';
  } finally {
    $('btn-close-day').disabled = false;
    $('btn-close-day').textContent = 'Buat ringkasan hari ini';
  }
}

async function toggleRecording() {
  const btn = $('btn-record');
  const stage = $('wave-stage');
  const label = $('record-label');
  const timer = $('record-timer');
  const micErr = $('mic-error');
  hideAlert(micErr);

  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    state.mediaRecorder.stop();
    return;
  }

  if (!navigator.onLine) {
    showAlert(micErr, 'Sedang offline. Rekam suara butuh internet — silakan tulis manual.', 'warn');
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    showAlert(micErr, 'Mikrofon tidak didukung. Silakan tulis manual di atas.', 'warn');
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
      stage.classList.remove('is-recording');
      label.textContent = 'Tekan lalu bicara';
      timer.textContent = 'Mengubah suara jadi tulisan…';

      const blob = new Blob(state.audioChunks, { type: recorder.mimeType || 'audio/webm' });
      try {
        const res = await fetch('/api/voice/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': blob.type || 'audio/webm', ...simFailHeaders() },
          body: blob,
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showAlert(micErr, 'Suara belum berhasil dibaca. Silakan perbaiki atau tulis manual.', 'warn');
          timer.textContent = 'Tekan tombol suara · maksimal 25 detik';
          return;
        }
        $('tx-input').value = data.transcript;
        timer.textContent = data.transcript ? 'Tulisan siap — silakan periksa.' : 'Suara belum terdengar jelas.';
        if (data.transcript) await runExtract();
      } catch {
        showAlert(micErr, 'Gagal mengirim rekaman. Silakan tulis manual.', 'warn');
        timer.textContent = 'Tekan tombol suara · maksimal 25 detik';
      }
    };

    recorder.start();
    btn.classList.add('is-recording');
    stage.classList.add('is-recording');
    label.textContent = 'Tekan untuk berhenti';
    timer.textContent = `Merekam 0d / ${MAX_RECORD_SECONDS}d`;
    state.recordInterval = setInterval(() => {
      state.recordSeconds += 1;
      timer.textContent = `Merekam ${state.recordSeconds}d / ${MAX_RECORD_SECONDS}d`;
      if (state.recordSeconds >= MAX_RECORD_SECONDS && recorder.state === 'recording') {
        recorder.stop();
      }
    }, 1000);
  } catch {
    showAlert(micErr, 'Izin mikrofon belum aktif. Ibu/Bapak bisa menulis manual.', 'warn');
  }
}

function updateOnlineBanner() {
  $('offline-banner').classList.toggle('hidden', navigator.onLine);
}

document.addEventListener('DOMContentLoaded', () => {
  loadState();
  updateOnlineBanner();

  window.addEventListener('online', updateOnlineBanner);
  window.addEventListener('offline', updateOnlineBanner);

  // Quiet dismissible PWA install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('install-banner').classList.remove('hidden');
  });
  $('btn-install-now').addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice.catch(() => null);
    state.deferredInstallPrompt = null;
    $('install-banner').classList.add('hidden');
  });
  $('btn-install-dismiss').addEventListener('click', () => {
    $('install-banner').classList.add('hidden');
  });

  // Register versioned static-shell service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Bottom nav
  document.querySelectorAll('.bottom-nav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  $('nav-mic-btn').addEventListener('click', () => openVoiceSheet(false));

  // Home quick actions & insight
  $('qa-record').addEventListener('click', () => openVoiceSheet(false));
  $('qa-debt').addEventListener('click', () => switchView('debts'));
  $('qa-stock').addEventListener('click', () => switchView('stock'));
  $('btn-insight-remind').addEventListener('click', () => {
    switchView('debts');
    setTimeout(() => $('reminder-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
  });
  $('btn-see-all-tx').addEventListener('click', () => switchView('notes'));
  $('btn-home-close').addEventListener('click', runClosing);
  $('btn-quick-restock').addEventListener('click', () => {
    openVoiceSheet(false);
    $('tx-input').value = 'Tambah stok beras 10 kilo dari agen.';
    runExtract();
  });

  // Voice sheet
  $('btn-close-sheet').addEventListener('click', closeVoiceSheet);
  $('voice-sheet-backdrop').addEventListener('click', (e) => {
    if (e.target === $('voice-sheet-backdrop')) closeVoiceSheet();
  });
  $('btn-record').addEventListener('click', toggleRecording);
  $('btn-type-focus').addEventListener('click', () => $('tx-input').focus());
  $('btn-extract').addEventListener('click', () => runExtract());
  $('btn-confirm-save').addEventListener('click', confirmAndSave);
  $('btn-edit-transcript').addEventListener('click', () => {
    $('confirm-card').classList.add('hidden');
    state.currentProposal = null;
    $('tx-input').focus();
  });
  $('btn-cancel-confirm').addEventListener('click', () => {
    $('confirm-card').classList.add('hidden');
    state.currentProposal = null;
    showAlert($('tx-status'), 'Dibatalkan — tidak ada yang masuk buku.', 'warn');
  });
  $('btn-apply-amount').addEventListener('click', () => {
    const val = Number($('clarification-amount').value);
    if (val > 0) runExtract({ amountOverride: val });
  });

  document.querySelectorAll('button[data-tx]').forEach((chip) => {
    chip.addEventListener('click', () => {
      openVoiceSheet(false);
      $('tx-input').value = chip.dataset.tx;
      runExtract();
    });
  });

  // Memory & closing
  $('btn-query').addEventListener('click', () => runMemoryQuery());
  $('memory-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runMemoryQuery();
  });
  document.querySelectorAll('button[data-q]').forEach((chip) => {
    chip.addEventListener('click', () => runMemoryQuery(chip.dataset.q));
  });
  $('btn-close-day').addEventListener('click', runClosing);

  // Reminder draft
  $('btn-draft-reminder').addEventListener('click', async () => {
    const customerId = $('debtor-select').value;
    const statusEl = $('reminder-status');
    hideAlert(statusEl);
    $('btn-draft-reminder').disabled = true;
    $('btn-draft-reminder').textContent = 'Membuat…';
    try {
      await api('/api/reminders/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId }),
      });
      await loadState();
      showAlert(statusEl, 'Draf siap — belum dikirim.', 'info');
    } catch (err) {
      showAlert(statusEl, err.message, 'error');
    } finally {
      $('btn-draft-reminder').disabled = false;
      $('btn-draft-reminder').textContent = 'Buat draf';
    }
  });

  // Powered-by strip opens Judge Proof
  $('powered-strip').addEventListener('click', () => {
    const details = $('judge-proof');
    details.open = true;
    details.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  $('btn-refresh').addEventListener('click', () => loadState(true));
  $('btn-reset-demo').addEventListener('click', async () => {
    if (!confirm('Reset semua data demo ke kondisi awal?')) return;
    $('btn-reset-demo').disabled = true;
    $('btn-reset-demo').textContent = 'Mereset…';
    try {
      const res = await api('/api/demo/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      renderState(res.state);
      $('confirm-card').classList.add('hidden');
      $('clarification-card').classList.add('hidden');
      $('memory-result').innerHTML = '';
      $('closing-result').innerHTML = '';
      hideAlert($('reminder-status'));
      switchView('home');
    } catch (err) {
      alert(`Reset gagal: ${err.message}`);
    } finally {
      $('btn-reset-demo').disabled = false;
      $('btn-reset-demo').textContent = 'Reset demo data';
    }
  });
});
