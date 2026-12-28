import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const LEDGER_PATH = path.join(DATA_DIR, 'ledger.json');

function isoDaysAgo(days, hour = 10, minute = 15) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
}

export function dateKey(isoString = new Date().toISOString()) {
  return String(isoString).slice(0, 10);
}

export function daysBetween(olderIso, newerIso = new Date().toISOString()) {
  const a = new Date(olderIso).getTime();
  const b = new Date(newerIso).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.floor((b - a) / (24 * 60 * 60 * 1000)));
}

export function formatIDR(amount) {
  const n = Math.round(Number(amount) || 0);
  return `Rp ${n.toLocaleString('id-ID')}`;
}

export function createInitialDemoData() {
  const now = new Date().toISOString();
  const tx1Date = isoDaysAgo(12, 9, 20);
  const tx2Date = isoDaysAgo(9, 14, 5);
  const tx3Date = isoDaysAgo(3, 16, 40);
  const tx4Date = isoDaysAgo(0, 2, 10);
  const tx5Date = isoDaysAgo(2, 7, 30);

  return {
    shop: {
      name: 'Warung Ibu Sari',
      tagline: 'Synthetic Demo Corner Shop',
      currency: 'IDR',
      owner: 'Ibu Sari',
      demo_only: true,
      updated_at: now,
    },
    customers: [
      {
        id: 'CUST-1',
        name: 'Budi Santoso',
        short_name: 'Budi',
        note: 'Regular neighbor, Gang Mawar. Usually pays cash on Friday.',
        created_at: isoDaysAgo(30),
      },
      {
        id: 'CUST-2',
        name: 'Pak Hendra',
        short_name: 'Hendra',
        note: 'Workshop mechanic, Jl. Melati. Prefers polite WhatsApp reminders.',
        created_at: isoDaysAgo(28),
      },
      {
        id: 'CUST-3',
        name: 'Ibu Dewi',
        short_name: 'Dewi',
        note: 'Tailor, Gang Kenanga. Often buys groceries on short-term credit.',
        created_at: isoDaysAgo(25),
      },
      {
        id: 'CUST-4',
        name: 'Siti Aminah',
        short_name: 'Siti',
        note: 'Neighbor, RT 02. Shares first name with Siti Rahayu.',
        created_at: isoDaysAgo(20),
      },
      {
        id: 'CUST-5',
        name: 'Siti Rahayu',
        short_name: 'Siti',
        note: 'Food stall helper, RT 04. Shares first name with Siti Aminah.',
        created_at: isoDaysAgo(18),
      },
    ],
    products: [
      {
        id: 'PROD-1',
        name: 'Beras 1 kg',
        english_name: 'Rice (1 kg)',
        aliases: ['beras', 'rice'],
        unit: 'kg',
        unit_price: 14000,
        stock_quantity: 8,
        low_stock_threshold: 10,
      },
      {
        id: 'PROD-2',
        name: 'Minyak Goreng 1 L',
        english_name: 'Cooking Oil (1 L)',
        aliases: ['minyak goreng', 'minyak', 'cooking oil', 'oil'],
        unit: 'L',
        unit_price: 18000,
        stock_quantity: 3,
        low_stock_threshold: 5,
      },
      {
        id: 'PROD-3',
        name: 'Gula Pasir 1 kg',
        english_name: 'Sugar (1 kg)',
        aliases: ['gula pasir', 'gula', 'sugar'],
        unit: 'kg',
        unit_price: 17000,
        stock_quantity: 12,
        low_stock_threshold: 5,
      },
      {
        id: 'PROD-4',
        name: 'Telur Ayam 1 kg',
        english_name: 'Eggs (1 kg)',
        aliases: ['telur ayam', 'telur', 'telor', 'eggs', 'egg'],
        unit: 'kg',
        unit_price: 28000,
        stock_quantity: 2,
        low_stock_threshold: 4,
      },
      {
        id: 'PROD-5',
        name: 'Kopi Sachet',
        english_name: 'Coffee Sachet',
        aliases: ['kopi sachet', 'kopi', 'coffee'],
        unit: 'sachet',
        unit_price: 2500,
        stock_quantity: 24,
        low_stock_threshold: 10,
      },
      {
        id: 'PROD-6',
        name: 'Mie Instan',
        english_name: 'Instant Noodles',
        aliases: ['mie instan', 'indomie', 'mie', 'noodles', 'noodle'],
        unit: 'pack',
        unit_price: 3500,
        stock_quantity: 18,
        low_stock_threshold: 10,
      },
    ],
    transactions: [
      {
        id: 'TX-001',
        customer_id: 'CUST-2',
        customer_name: 'Pak Hendra',
        type: 'sale',
        items: [
          { product_id: 'PROD-1', name: 'Beras 1 kg', quantity: 2, unit: 'kg', unit_price: 14000, subtotal: 28000 },
          { product_id: 'PROD-2', name: 'Minyak Goreng 1 L', quantity: 1, unit: 'L', unit_price: 18000, subtotal: 18000 },
        ],
        item: 'Beras 1 kg (2 kg), Minyak Goreng 1 L (1 L)',
        quantity: 3,
        total_amount: 46000,
        paid_amount: 10000,
        debt_amount: 36000,
        note: 'Partial payment; balance added to notebook credit.',
        source_text: 'Pak Hendra ambil beras 2 kilo dan minyak 1 liter, bayar 10 ribu, sisanya utang.',
        created_at: tx1Date,
        confirmed_at: tx1Date,
      },
      {
        id: 'TX-002',
        customer_id: 'CUST-3',
        customer_name: 'Ibu Dewi',
        type: 'sale',
        items: [
          { product_id: 'PROD-4', name: 'Telur Ayam 1 kg', quantity: 1, unit: 'kg', unit_price: 28000, subtotal: 28000 },
          { product_id: 'PROD-3', name: 'Gula Pasir 1 kg', quantity: 1, unit: 'kg', unit_price: 17000, subtotal: 17000 },
        ],
        item: 'Telur Ayam 1 kg (1 kg), Gula Pasir 1 kg (1 kg)',
        quantity: 2,
        total_amount: 45000,
        paid_amount: 10000,
        debt_amount: 35000,
        note: 'Promised to settle after tailoring order is paid.',
        source_text: 'Ibu Dewi beli telur 1 kilo sama gula 1 kilo, baru bayar 10 ribu, utang 35 ribu.',
        created_at: tx2Date,
        confirmed_at: tx2Date,
      },
      {
        id: 'TX-003',
        customer_id: 'CUST-1',
        customer_name: 'Budi Santoso',
        type: 'sale',
        items: [
          { product_id: 'PROD-5', name: 'Kopi Sachet', quantity: 4, unit: 'sachet', unit_price: 2500, subtotal: 10000 },
          { product_id: 'PROD-6', name: 'Mie Instan', quantity: 2, unit: 'pack', unit_price: 3500, subtotal: 7000 },
        ],
        item: 'Kopi Sachet (4 sachet), Mie Instan (2 pack)',
        quantity: 6,
        total_amount: 17000,
        paid_amount: 2000,
        debt_amount: 15000,
        note: 'Small afternoon snack purchase on credit.',
        source_text: 'Budi ambil kopi 4 sachet sama mie 2, bayar 2 ribu dulu, sisanya utang 15 ribu.',
        created_at: tx3Date,
        confirmed_at: tx3Date,
      },
      {
        id: 'TX-005',
        customer_id: null,
        customer_name: null,
        type: 'stock_addition',
        items: [
          { product_id: 'PROD-3', name: 'Gula Pasir 1 kg', quantity: 10, unit: 'kg', unit_price: 17000, subtotal: 0 },
        ],
        item: 'Gula Pasir 1 kg',
        quantity: 10,
        total_amount: 0,
        paid_amount: 0,
        debt_amount: 0,
        note: 'Weekly restock from neighborhood distributor.',
        source_text: 'Tambah stok gula pasir 10 kilo dari agen.',
        created_at: tx5Date,
        confirmed_at: tx5Date,
      },
      {
        id: 'TX-004',
        customer_id: 'CUST-4',
        customer_name: 'Siti Aminah',
        type: 'sale',
        items: [
          { product_id: 'PROD-3', name: 'Gula Pasir 1 kg', quantity: 2, unit: 'kg', unit_price: 17000, subtotal: 34000 },
        ],
        item: 'Gula Pasir 1 kg',
        quantity: 2,
        total_amount: 34000,
        paid_amount: 34000,
        debt_amount: 0,
        note: 'Cash sale paid in full.',
        source_text: 'Siti Aminah beli gula 2 kilo, bayar tunai 34 ribu.',
        created_at: tx4Date,
        confirmed_at: tx4Date,
      },
    ],
    memory_notes: [
      {
        id: 'MEM-TX-001',
        text: 'TX-001: Pak Hendra bought 2 kg Beras (rice) and 1 L Minyak Goreng (cooking oil). Paid Rp 10.000, owed Rp 36.000. Workshop mechanic, Jl. Melati.',
        related_customer: 'Pak Hendra',
        related_product: 'Beras 1 kg, Minyak Goreng 1 L',
        source_transaction_id: 'TX-001',
        created_at: tx1Date,
      },
      {
        id: 'MEM-TX-002',
        text: 'TX-002: Ibu Dewi bought 1 kg Telur Ayam (eggs) and 1 kg Gula Pasir (sugar). Paid Rp 10.000, owed Rp 35.000. Tailor, Gang Kenanga.',
        related_customer: 'Ibu Dewi',
        related_product: 'Telur Ayam 1 kg, Gula Pasir 1 kg',
        source_transaction_id: 'TX-002',
        created_at: tx2Date,
      },
      {
        id: 'MEM-TX-003',
        text: 'TX-003: Budi Santoso bought 4 Kopi Sachet (coffee) and 2 Mie Instan (instant noodles). Paid Rp 2.000, owed Rp 15.000. Regular neighbor, Gang Mawar.',
        related_customer: 'Budi Santoso',
        related_product: 'Kopi Sachet, Mie Instan',
        source_transaction_id: 'TX-003',
        created_at: tx3Date,
      },
      {
        id: 'MEM-TX-005',
        text: 'TX-005: Stock addition of 10 kg Gula Pasir (sugar) from neighborhood distributor.',
        related_customer: '',
        related_product: 'Gula Pasir 1 kg',
        source_transaction_id: 'TX-005',
        created_at: tx5Date,
      },
      {
        id: 'MEM-TX-004',
        text: 'TX-004: Siti Aminah bought 2 kg Gula Pasir (sugar) for Rp 34.000 cash in full. Neighbor, RT 02.',
        related_customer: 'Siti Aminah',
        related_product: 'Gula Pasir 1 kg',
        source_transaction_id: 'TX-004',
        created_at: tx4Date,
      },
      {
        id: 'MEM-CUST-2',
        text: 'Customer profile: Pak Hendra is a workshop mechanic on Jl. Melati who prefers polite reminders.',
        related_customer: 'Pak Hendra',
        related_product: '',
        source_transaction_id: 'TX-001',
        created_at: isoDaysAgo(28),
      },
      {
        id: 'MEM-CUST-3',
        text: 'Customer profile: Ibu Dewi is a tailor in Gang Kenanga who often buys groceries on short-term credit.',
        related_customer: 'Ibu Dewi',
        related_product: '',
        source_transaction_id: 'TX-002',
        created_at: isoDaysAgo(25),
      },
    ],
    closing_reports: [],
    reminder_drafts: [],
    counters: {
      tx: 5,
      closing: 0,
      reminder: 0,
    },
  };
}

export function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadLedger() {
  ensureDataDir();
  if (!fs.existsSync(LEDGER_PATH)) {
    const initial = createInitialDemoData();
    saveLedger(initial);
    return initial;
  }
  const raw = fs.readFileSync(LEDGER_PATH, 'utf8');
  return JSON.parse(raw);
}

export function saveLedger(ledger) {
  ensureDataDir();
  ledger.shop.updated_at = new Date().toISOString();
  const tmpPath = `${LEDGER_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(ledger, null, 2), 'utf8');
  fs.renameSync(tmpPath, LEDGER_PATH);
  return ledger;
}

export function resetDemoData() {
  const initial = createInitialDemoData();
  saveLedger(initial);
  return initial;
}

export function getLowStockProducts(ledger) {
  return ledger.products.filter((p) => Number(p.stock_quantity) <= Number(p.low_stock_threshold));
}

export function getCustomerDebts(ledger) {
  const byCustomer = new Map();

  for (const customer of ledger.customers) {
    byCustomer.set(customer.id, {
      customer_id: customer.id,
      customer_name: customer.name,
      note: customer.note,
      total_debt_added: 0,
      total_payments: 0,
      outstanding_amount: 0,
      debt_transactions: [],
      payment_transactions: [],
      oldest_debt_date: null,
      days_overdue: 0,
      source_ids: [],
    });
  }

  const sortedTx = [...ledger.transactions].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  for (const tx of sortedTx) {
    if (!tx.customer_id || !byCustomer.has(tx.customer_id)) continue;
    const entry = byCustomer.get(tx.customer_id);
    if (tx.type === 'sale' && Number(tx.debt_amount) > 0) {
      entry.total_debt_added += Number(tx.debt_amount);
      entry.debt_transactions.push(tx);
      entry.source_ids.push(tx.id);
    } else if (tx.type === 'debt_payment' && Number(tx.paid_amount) > 0) {
      entry.total_payments += Number(tx.paid_amount);
      entry.payment_transactions.push(tx);
      entry.source_ids.push(tx.id);
    }
  }

  const results = [];
  for (const entry of byCustomer.values()) {
    entry.outstanding_amount = Math.max(0, entry.total_debt_added - entry.total_payments);
    if (entry.outstanding_amount <= 0) continue;

    // Walk FIFO across debt transactions to find the oldest still-unpaid debt date
    let paidRemaining = entry.total_payments;
    let oldestUnpaidTx = null;
    for (const dtx of entry.debt_transactions) {
      const debt = Number(dtx.debt_amount) || 0;
      if (paidRemaining >= debt) {
        paidRemaining -= debt;
      } else {
        oldestUnpaidTx = dtx;
        break;
      }
    }
    if (!oldestUnpaidTx && entry.debt_transactions.length > 0) {
      oldestUnpaidTx = entry.debt_transactions[0];
    }

    entry.oldest_debt_date = oldestUnpaidTx ? oldestUnpaidTx.created_at : null;
    entry.days_overdue = entry.oldest_debt_date ? daysBetween(entry.oldest_debt_date) : 0;
    entry.older_than_week = entry.days_overdue > 7;
    results.push(entry);
  }

  results.sort((a, b) => b.days_overdue - a.days_overdue || b.outstanding_amount - a.outstanding_amount);
  return results;
}

export function addConfirmedTransaction(ledger, proposal) {
  ledger.counters.tx = (ledger.counters.tx || ledger.transactions.length) + 1;
  const txId = `TX-${String(ledger.counters.tx).padStart(3, '0')}`;
  const now = new Date().toISOString();

  const items = Array.isArray(proposal.items) ? proposal.items : [];
  if (proposal.type === 'sale') {
    for (const item of items) {
      const prod = ledger.products.find((p) => p.id === item.product_id);
      if (prod) {
        prod.stock_quantity = Math.max(0, Number(prod.stock_quantity) - Number(item.quantity || 0));
      }
    }
  } else if (proposal.type === 'stock_addition') {
    for (const item of items) {
      const prod = ledger.products.find((p) => p.id === item.product_id);
      if (prod) {
        prod.stock_quantity = Number(prod.stock_quantity) + Number(item.quantity || 0);
      }
    }
  }

  const tx = {
    id: txId,
    customer_id: proposal.customer_id || null,
    customer_name: proposal.customer_name || null,
    type: proposal.type,
    items,
    item: proposal.item || items.map((i) => `${i.name} (${i.quantity} ${i.unit})`).join(', ') || 'General transaction',
    quantity: Number(proposal.quantity || items.reduce((s, i) => s + Number(i.quantity || 0), 0) || 1),
    total_amount: Math.max(0, Math.round(Number(proposal.total_amount) || 0)),
    paid_amount: Math.max(0, Math.round(Number(proposal.paid_amount) || 0)),
    debt_amount: Math.max(0, Math.round(Number(proposal.debt_amount) || 0)),
    note: proposal.note || '',
    source_text: String(proposal.source_text || '').trim(),
    created_at: now,
    confirmed_at: now,
  };

  ledger.transactions.push(tx);

  const memoryNote = buildMemoryNoteForTransaction(tx);
  ledger.memory_notes.push(memoryNote);

  saveLedger(ledger);
  return { transaction: tx, memoryNote };
}

export function buildMemoryNoteForTransaction(tx) {
  let summary = '';
  if (tx.type === 'stock_addition') {
    summary = `${tx.id}: Added stock of ${tx.quantity} ${tx.item}. Note: ${tx.source_text}`;
  } else if (tx.type === 'debt_payment') {
    summary = `${tx.id}: ${tx.customer_name || 'Customer'} paid ${formatIDR(tx.paid_amount)} toward existing debt. Source: ${tx.source_text}`;
  } else {
    const debtClause = tx.debt_amount > 0 ? `, remaining debt ${formatIDR(tx.debt_amount)}` : ', paid in full';
    summary = `${tx.id}: ${tx.customer_name || 'Walk-in customer'} bought ${tx.item}. Total ${formatIDR(tx.total_amount)}, paid ${formatIDR(tx.paid_amount)}${debtClause}. Source: ${tx.source_text}`;
  }
  return {
    id: `MEM-${tx.id}`,
    text: summary,
    related_customer: tx.customer_name || '',
    related_product: tx.item || '',
    source_transaction_id: tx.id,
    created_at: tx.created_at,
  };
}

export function saveClosingReport(ledger, report) {
  ledger.counters.closing = (ledger.counters.closing || ledger.closing_reports.length) + 1;
  const saved = {
    id: `CLOSE-${String(ledger.counters.closing).padStart(3, '0')}`,
    ...report,
    created_at: new Date().toISOString(),
  };
  ledger.closing_reports.unshift(saved);
  saveLedger(ledger);
  return saved;
}

export function createReminderDraft(ledger, draft) {
  ledger.counters.reminder = (ledger.counters.reminder || ledger.reminder_drafts.length) + 1;
  const saved = {
    id: `REM-${String(ledger.counters.reminder).padStart(3, '0')}`,
    ...draft,
    status: 'draft',
    sent: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  ledger.reminder_drafts.unshift(saved);
  saveLedger(ledger);
  return saved;
}

export function updateReminderDraft(ledger, id, { action, message_id, message_en }) {
  const draft = ledger.reminder_drafts.find((r) => r.id === id);
  if (!draft) return null;

  if (typeof message_id === 'string' && message_id.trim()) {
    draft.message_id = message_id.trim();
  }
  if (typeof message_en === 'string' && message_en.trim()) {
    draft.message_en = message_en.trim();
  }

  if (action === 'approve') {
    draft.status = 'approved_demo_only';
    draft.sent = false;
    draft.decision_note = 'Owner approved for demo only. No external WhatsApp, SMS, or email was sent.';
  } else if (action === 'reject') {
    draft.status = 'rejected';
    draft.sent = false;
    draft.decision_note = 'Owner rejected this draft. It will not be sent.';
  } else if (action === 'edit') {
    draft.status = 'draft';
    draft.sent = false;
    draft.decision_note = 'Draft updated by owner. Still waiting for approval or rejection.';
  }

  draft.updated_at = new Date().toISOString();
  saveLedger(ledger);
  return draft;
}
