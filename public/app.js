const state = {
  data: null,
  currentProposal: null,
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

function openTypeDrawer(focus = false) {
  const drawer = $('type-drawer');
  drawer.classList.remove('hidden');
  $('btn-toggle-type').setAttribute('aria-expanded', 'true');
  if (focus) $('tx-input').focus();
}

function revealCard(id) {
  const el = $(id);
  el.classList.remove('hidden');
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  el.focus({ preventScroll: true });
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

function renderState(data) {
  state.data = data;
  $('shop-name').textContent = data.shop.name;
  $('proof-sprite').textContent = data.sprite_name;

  const overdueCount = data.summary.overdue_week_count || 0;
  const overduePart = overdueCount > 0
    ? `<span class="overdue-note">${overdueCount} utang lebih dari seminggu</span>`
    : 'tidak ada utang lebih dari seminggu';
  $('daily-summary-line').innerHTML =
    `Hari ini: uang masuk ${formatIDR(data.summary.cash_received_today)} &middot; total utang ${formatIDR(data.summary.total_unresolved_debt)} &middot; ${overduePart}`;

  renderConnectorStatus(data.connectors);

  const select = $('debtor-select');
  if (data.debts.length === 0) {
    select.innerHTML = '<option value="">Tidak ada utang</option>';
    $('btn-draft-reminder').disabled = true;
  } else {
    $('btn-draft-reminder').disabled = false;
    select.innerHTML = data.debts
      .map(
        (d) =>
          `<option value="${escapeHtml(d.customer_id)}">${escapeHtml(d.customer_name)} — ${formatIDR(d.outstanding_amount)} (${d.days_overdue} hari${d.older_than_week ? ', lewat seminggu' : ''})</option>`
      )
      .join('');
  }

  renderReminders(data.reminder_drafts || []);
  renderLedgerStrip(data);
}

function renderReminders(drafts) {
  const container = $('reminder-list');
  if (!drafts.length) {
    container.innerHTML = '<p class="empty-state">Belum ada draf pengingat. Pilih pelanggan lalu tekan <strong>Buat draf</strong>.</p>';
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
        <article class="answer-card" data-reminder-id="${escapeHtml(d.id)}">
          <div class="answer-top">
            <span class="answer-name">${escapeHtml(d.customer_name)}</span>
            <span class="money money-md">${formatIDR(d.amount)}</span>
          </div>
          <p class="answer-meta" style="margin-bottom:8px;">
            <span class="badge ${badgeClass}">${escapeHtml(statusLabel)}</span>
            &nbsp;Sejak ${escapeHtml(d.oldest_debt_date)} (${d.days_overdue} hari) &middot; Sumber: <code>${escapeHtml((d.source_ids || []).join(', '))}</code>
          </p>
          <label class="field-label" for="rem-text-${escapeHtml(d.id)}">Pesan sopan (bisa diubah)</label>
          <textarea id="rem-text-${escapeHtml(d.id)}" class="rem-msg-id" rows="3">${escapeHtml(d.message_id)}</textarea>
          <p class="muted small" style="margin:8px 0;"><strong>English subtitle:</strong> ${escapeHtml(d.message_en)}</p>
          <div class="actions">
            <button class="btn btn-primary btn-sm" type="button" data-rem-action="approve" data-rem-id="${escapeHtml(d.id)}">Setujui draf</button>
            <button class="btn btn-secondary btn-sm" type="button" data-rem-action="edit" data-rem-id="${escapeHtml(d.id)}">Ubah</button>
            <button class="btn btn-danger-quiet btn-sm" type="button" data-rem-action="reject" data-rem-id="${escapeHtml(d.id)}">Tolak</button>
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
        await loadState();
        if (action === 'approve') {
          showAlert(statusEl, 'Disetujui untuk demo — tetap tidak dikirim. Tidak ada pesan yang keluar.', 'ok');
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

function renderLedgerStrip(data) {
  $('tab-tx').innerHTML = `
    <ul class="ledger-rows">
      ${data.transactions
        .slice(0, 8)
        .map((tx) => {
          const isDebt = tx.debt_amount > 0;
          const isStock = tx.type === 'stock_addition';
          const badge = isStock
            ? '<span class="badge badge-info">Stok masuk</span>'
            : isDebt
            ? `<span class="badge badge-warn">Utang ${formatIDR(tx.debt_amount)}</span>`
            : `<span class="badge badge-success">Lunas ${formatIDR(tx.paid_amount)}</span>`;
          return `
            <li class="ledger-row">
              <div>
                <span class="ledger-row-title">${escapeHtml(tx.customer_name || 'Stok warung')}</span>
                <span class="ledger-row-sub"><code>${escapeHtml(tx.id)}</code> &middot; ${escapeHtml(tx.item)}</span>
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
            <div>
              <span class="ledger-row-title">${escapeHtml(d.customer_name)}</span>
              <span class="ledger-row-sub">${escapeHtml(String(d.oldest_debt_date || '').slice(0, 10))} (${d.days_overdue} hari) &middot; <code>${escapeHtml((d.source_ids || []).join(', '))}</code></span>
            </div>
            <div class="ledger-row-right">
              <span class="money money-md ${d.older_than_week ? 'money-danger' : 'money-debt'}">${formatIDR(d.outstanding_amount)}</span>
              <span class="ledger-row-sub">${d.older_than_week ? 'Lebih dari seminggu' : 'Belum lunas'}</span>
            </div>
          </li>`
          )
          .join('')}
      </ul>`
    : '<p class="empty-state">Tidak ada utang pelanggan.</p>';

  $('tab-stock').innerHTML = `
    <ul class="ledger-rows">
      ${data.products
        .map((p) => {
          const isLow = p.stock_quantity <= p.low_stock_threshold;
          return `
            <li class="ledger-row">
              <div>
                <span class="ledger-row-title">${escapeHtml(p.name)}</span>
                <span class="ledger-row-sub">${formatIDR(p.unit_price)}/${escapeHtml(p.unit)}</span>
              </div>
              <div class="ledger-row-right">
                <span class="badge ${isLow ? 'badge-warn' : 'badge-success'}">${p.stock_quantity} ${escapeHtml(p.unit)} ${isLow ? 'Menipis' : 'Aman'}</span>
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
    openTypeDrawer(true);
    showAlert($('tx-status'), 'Bicara atau tulis transaksi dulu, lalu tekan Periksa dulu.', 'warn');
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
          b.className = 'btn btn-secondary btn-sm';
          b.textContent = c.note ? `${c.name} (${c.note})` : c.name;
          b.addEventListener('click', () => runExtract({ customerIdOverride: c.id }));
          candBox.appendChild(b);
        }
      }
      $('clarification-amount-box').classList.toggle('hidden', res.reason !== 'missing_amount');
      revealCard('clarification-card');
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
        </div>
      `
      : `
        <div class="money-tile">
          <span class="money-tile-label">Total</span>
          <span class="money money-lg">${formatIDR(p.total_amount)}</span>
        </div>
        <div class="money-tile">
          <span class="money-tile-label">Dibayar</span>
          <span class="money money-lg money-ok">${formatIDR(p.paid_amount)}</span>
        </div>
      `;

    $('confirm-meta').innerHTML = `
      <div><dt>Pelanggan</dt><dd>${escapeHtml(p.customer_name || 'Stok warung')}</dd></div>
      <div><dt>Barang</dt><dd>${escapeHtml(p.item)}</dd></div>
    `;
    $('confirm-source').textContent = p.source_text;
    $('confirm-calc').textContent = p.calculation_note || '';
    revealCard('confirm-card');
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
    const syncNote = res.pinecone_sync?.usedPinecone
      ? 'Ingatan diperbarui.'
      : 'Tersimpan di buku lokal.';
    showAlert($('tx-status'), `Tersimpan (${res.transaction.id}). ${syncNote}`, 'ok');
    await loadState();
  } catch (err) {
    showAlert($('tx-status'), `Gagal menyimpan: ${err.message}`, 'error');
  } finally {
    $('btn-confirm-save').disabled = false;
    $('btn-confirm-save').textContent = 'Setuju & simpan';
  }
}

async function runMemoryQuery(presetQuestion = null) {
  if (presetQuestion !== null) {
    $('memory-input').value = presetQuestion;
  }
  const question = $('memory-input').value.trim();
  const statusEl = $('memory-status');
  const resultEl = $('memory-result');
  hideAlert(statusEl);
  revealCard('memory-card');

  if (!question) {
    showAlert(statusEl, 'Tulis pertanyaan tentang utang, stok, atau pelanggan.', 'warn');
    return;
  }
  $('btn-query').disabled = true;
  $('btn-query').textContent = 'Mencari...';
  resultEl.innerHTML = '<p class="empty-state">Mencari di buku catatan...</p>';
  try {
    const res = await api('/api/memory/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });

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
                ${r.older_than_week ? '<span class="badge badge-danger">Lebih dari seminggu</span>' : '<span class="badge badge-warn">Belum lunas</span>'}
                &nbsp;${r.days_overdue} hari (${escapeHtml(r.date)}) &middot; Sumber: <code>${escapeHtml((r.source_ids || []).join(', '))}</code>
              </p>
            </article>`;
        }
        if (r.type === 'stock') {
          return `
            <article class="answer-card">
              <div class="answer-top">
                <span class="answer-name">${escapeHtml(r.title)}</span>
                <span class="badge ${r.is_low ? 'badge-warn' : 'badge-success'}">${r.quantity} ${escapeHtml(r.unit)} tersisa</span>
              </div>
              <p class="answer-meta">Batas minimum: ${r.threshold} ${escapeHtml(r.unit)} &middot; ${escapeHtml(r.unit_price_formatted)}</p>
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

    const pcNote = res.pinecone?.usedPinecone
      ? `Buku lokal + ingatan Pinecone (${res.pinecone.hits.length} hasil)`
      : 'Buku lokal (cadangan)';

    resultEl.innerHTML = `
      ${cardsHtml}
      <div class="source-box">
        <span class="source-label">Sumber catatan &middot; ${escapeHtml(pcNote)}</span>
        <p style="margin:0;font-size:14px;">${escapeHtml(res.answer)}</p>
        ${sourcesHtml}
      </div>
    `;
  } catch (err) {
    showAlert(statusEl, err.message, 'error');
    resultEl.innerHTML = '';
  } finally {
    $('btn-query').disabled = false;
    $('btn-query').textContent = 'Tanya';
  }
}

async function runClosing() {
  const statusEl = $('closing-status');
  const resultEl = $('closing-result');
  hideAlert(statusEl);
  revealCard('closing-card');
  $('btn-close-day').disabled = true;
  $('btn-close-day').textContent = 'Menyiapkan...';
  resultEl.innerHTML = '<p class="empty-state">Menghitung ringkasan hari ini dan menyimpan laporan ke Box...</p>';
  try {
    const res = await api('/api/closing/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    const boxProof = res.box?.ok
      ? `
        <div class="box-proof">
          <span class="badge badge-connected">${res.box.reused ? 'Pakai laporan Box yang sama' : 'Tersimpan di Box'}</span>
          <p style="margin:8px 0 0;">
            Folder: <code>${escapeHtml(res.box.folder_name)}</code> &middot;
            <a href="${escapeHtml(res.box.box_url)}" target="_blank" rel="noopener">${escapeHtml(res.box.file_name)}</a>
          </p>
        </div>`
      : `<div class="alert alert-warn">Box sementara tidak terhubung. Ringkasan tetap tersimpan di buku lokal.</div>`;

    const audioHtml = res.tts?.ok
      ? `<audio controls src="data:${escapeHtml(res.tts.mimeType)};base64,${res.tts.audioBase64}"></audio><p class="muted small" style="margin:6px 0 0;">${res.tts.cached ? 'Suara dari cache lokal' : 'Ringkasan suara Deepgram'}</p>`
      : `<p class="muted small" style="margin:6px 0 0;">Ringkasan suara sedang memakai teks cadangan.</p>`;

    resultEl.innerHTML = `
      <ul class="ruled-list">
        <li><span>Uang masuk hari ini</span><strong class="money money-md money-ok">${formatIDR(res.summary.cash_received)}</strong></li>
        <li><span>Utang baru hari ini</span><strong class="money money-md money-debt">${formatIDR(res.summary.new_credit)}</strong></li>
        <li><span>Pembayaran utang</span><strong class="money money-md">${formatIDR(res.summary.payments_received)}</strong></li>
        <li><span>Utang belum lunas</span><strong class="money money-md money-danger">${formatIDR(res.summary.total_unresolved_debt)}</strong></li>
        <li><span>Stok hampir habis</span><strong>${res.summary.low_stock_items.length} barang</strong></li>
      </ul>
      ${boxProof}
      <div class="source-box">
        <span class="source-label">Ringkasan suara</span>
        <p style="margin:0;font-size:14px;">${escapeHtml(res.spoken_text)}</p>
        ${audioHtml}
      </div>
    `;
    await loadState();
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
  const label = $('record-label');
  const sub = $('record-sub');
  const timer = $('record-timer');
  const micErr = $('mic-error');
  hideAlert(micErr);

  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    state.mediaRecorder.stop();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    openTypeDrawer(true);
    showAlert(micErr, 'Mikrofon tidak didukung di browser ini. Silakan pakai Tulis saja di bawah.', 'warn');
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
      label.textContent = 'Catat penjualan / utang';
      sub.textContent = 'Tekan lalu bicara · maksimal 25 detik';
      timer.textContent = 'Mengubah suara jadi tulisan...';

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
          openTypeDrawer(true);
          showAlert(micErr, 'Suara belum berhasil dibaca. Silakan perbaiki atau tulis manual di bawah.', 'warn');
          timer.textContent = '';
          return;
        }
        openTypeDrawer(false);
        $('tx-input').value = data.transcript;
        timer.textContent = data.transcript ? 'Tulisan siap — silakan periksa.' : 'Suara belum terdengar jelas.';
        if (data.transcript) await runExtract();
      } catch (err) {
        openTypeDrawer(true);
        showAlert(micErr, 'Gagal mengirim rekaman. Silakan tulis manual di bawah.', 'warn');
        timer.textContent = '';
      }
    };

    recorder.start();
    btn.classList.add('is-recording');
    label.textContent = 'Tekan untuk berhenti';
    sub.textContent = 'Sedang merekam...';
    timer.textContent = `0d / ${MAX_RECORD_SECONDS}d`;
    state.recordInterval = setInterval(() => {
      state.recordSeconds += 1;
      timer.textContent = `${state.recordSeconds}d / ${MAX_RECORD_SECONDS}d`;
      if (state.recordSeconds >= MAX_RECORD_SECONDS && recorder.state === 'recording') {
        recorder.stop();
      }
    }, 1000);
  } catch {
    openTypeDrawer(true);
    showAlert(micErr, 'Izin mikrofon belum aktif. Ibu/Bapak tetap bisa menulis manual di bawah.', 'warn');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadState();

  $('btn-record').addEventListener('click', toggleRecording);
  $('btn-toggle-type').addEventListener('click', () => {
    const drawer = $('type-drawer');
    const willOpen = drawer.classList.contains('hidden');
    drawer.classList.toggle('hidden', !willOpen);
    $('btn-toggle-type').setAttribute('aria-expanded', String(willOpen));
    if (willOpen) $('tx-input').focus();
  });

  $('btn-extract').addEventListener('click', () => runExtract());
  $('btn-confirm-save').addEventListener('click', confirmAndSave);
  $('btn-edit-transcript').addEventListener('click', () => {
    $('confirm-card').classList.add('hidden');
    state.currentProposal = null;
    openTypeDrawer(true);
  });
  $('btn-cancel-confirm').addEventListener('click', () => {
    $('confirm-card').classList.add('hidden');
    state.currentProposal = null;
    showAlert($('tx-status'), 'Dibatalkan — tidak ada yang masuk buku.', 'warn');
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
      openTypeDrawer(false);
      $('tx-input').value = chip.dataset.tx;
      runExtract();
    });
  });

  // 3 quiet shortcuts
  $('shortcut-debt').addEventListener('click', () => runMemoryQuery('Siapa saja yang utangnya lebih dari seminggu?'));
  $('shortcut-stock').addEventListener('click', () => runMemoryQuery('Stok apa yang hampir habis?'));
  $('shortcut-close').addEventListener('click', runClosing);

  $('btn-query').addEventListener('click', () => runMemoryQuery());
  $('memory-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runMemoryQuery();
  });

  $('btn-close-day').addEventListener('click', runClosing);
  $('btn-open-reminder').addEventListener('click', () => revealCard('reminder-card'));

  $('btn-draft-reminder').addEventListener('click', async () => {
    const customerId = $('debtor-select').value;
    const statusEl = $('reminder-status');
    hideAlert(statusEl);
    $('btn-draft-reminder').disabled = true;
    $('btn-draft-reminder').textContent = 'Membuat...';
    try {
      await api('/api/reminders/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId }),
      });
      await loadState();
      showAlert(statusEl, 'Draf siap — belum dikirim. Silakan ubah, setujui, atau tolak.', 'info');
    } catch (err) {
      showAlert(statusEl, err.message, 'error');
    } finally {
      $('btn-draft-reminder').disabled = false;
      $('btn-draft-reminder').textContent = 'Buat draf';
    }
  });

  // Powered-by strip opens Judge Proof details
  $('powered-strip').addEventListener('click', () => {
    const details = $('judge-proof');
    details.open = true;
    details.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  $('btn-refresh').addEventListener('click', () => loadState(true));
  $('btn-reset-demo').addEventListener('click', async () => {
    if (!confirm('Reset semua data demo ke kondisi awal?')) return;
    $('btn-reset-demo').disabled = true;
    $('btn-reset-demo').textContent = 'Mereset...';
    try {
      const res = await api('/api/demo/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      renderState(res.state);
      ['confirm-card', 'clarification-card', 'memory-card', 'closing-card', 'reminder-card'].forEach((id) =>
        $(id).classList.add('hidden')
      );
      showAlert($('tx-status'), 'Data demo sudah kembali ke kondisi awal.', 'ok');
    } catch (err) {
      showAlert($('tx-status'), `Reset gagal: ${err.message}`, 'error');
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
