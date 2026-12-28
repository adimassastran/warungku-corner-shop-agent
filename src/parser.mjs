import { formatIDR, getCustomerDebts } from './ledger.mjs';

const ID_WORDS = {
  nol: 0,
  kosong: 0,
  satu: 1,
  se: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
  delapan: 8,
  sembilan: 9,
  sepuluh: 10,
  sebelas: 11,
  seratus: 100,
  seribu: 1000,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
};

function parseIndonesianNumberPhrase(phrase) {
  const tokens = phrase
    .toLowerCase()
    .replace(/[^a-z0-9\s.,]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/[.,]+$/, ''))
    .filter(Boolean);

  let total = 0;
  let current = 0;
  let matched = false;

  for (const tok of tokens) {
    if (/^\d{1,3}(\.\d{3})+$/.test(tok)) {
      current += Number(tok.replace(/\./g, ''));
      matched = true;
    } else if (/^\d+(,\d+)?$/.test(tok)) {
      current += Number(tok.replace(',', '.'));
      matched = true;
    } else if (tok === 'setengah' || tok === 'half') {
      current += 0.5;
      matched = true;
    } else if (tok in ID_WORDS) {
      current += ID_WORDS[tok];
      matched = true;
    } else if (tok === 'belas') {
      current = (current || 1) + 10;
      matched = true;
    } else if (tok === 'puluh') {
      current = (current || 1) * 10;
      matched = true;
    } else if (tok === 'ratus' || tok === 'hundred') {
      current = (current || 1) * 100;
      matched = true;
    } else if (tok === 'seratus') {
      current += 100;
      matched = true;
    } else if (tok === 'ribu' || tok === 'rb' || tok === 'k' || tok === 'thousand') {
      total += (current || 1) * 1000;
      current = 0;
      matched = true;
    } else if (tok === 'juta' || tok === 'million') {
      total += (current || 1) * 1000000;
      current = 0;
      matched = true;
    } else if (matched) {
      break;
    }
  }

  const value = total + current;
  return matched && value > 0 ? value : null;
}

function parseAmountNearKeyword(text, keywords) {
  const lower = text.toLowerCase();
  for (const kw of keywords) {
    const regex = new RegExp(`(?:${kw})\\s+(?:rp\\.?\\s*)?([a-z0-9.,]+(?:\\s+[a-z0-9.,]+){0,4})`, 'i');
    const match = lower.match(regex);
    if (!match) continue;
    const raw = match[1].trim();
    // Direct numeric with suffix like 30rb, 30k, 30.000
    const shortNum = raw.match(/^(\d+(?:[.,]\d+)?)\s*(rb|ribu|k|jt|juta)?\b/i);
    if (shortNum) {
      const cleaned = shortNum[1].includes('.') && /\.\d{3}$/.test(shortNum[1])
        ? Number(shortNum[1].replace(/\./g, ''))
        : Number(shortNum[1].replace(',', '.'));
      const unit = (shortNum[2] || '').toLowerCase();
      if (unit === 'rb' || unit === 'ribu' || unit === 'k') return Math.round(cleaned * 1000);
      if (unit === 'jt' || unit === 'juta') return Math.round(cleaned * 1000000);
      if (cleaned >= 100) return Math.round(cleaned);
    }
    const wordVal = parseIndonesianNumberPhrase(raw);
    if (wordVal !== null && wordVal >= 100) return Math.round(wordVal);
  }
  return null;
}

function extractAllAmounts(text) {
  const found = [];
  const lower = text.toLowerCase();

  // Catch numeric patterns like "30.000", "30rb", "30k", "30000", "rp 30000"
  const numRegex = /(?:rp\.?\s*)?(\d{1,3}(?:\.\d{3})+|\d+(?:[.,]\d+)?)\s*(rb|ribu|k|jt|juta)?\b/gi;
  for (const m of lower.matchAll(numRegex)) {
    const rawNum = m[1];
    const suffix = (m[2] || '').toLowerCase();
    const num = /^\d{1,3}(\.\d{3})+$/.test(rawNum)
      ? Number(rawNum.replace(/\./g, ''))
      : Number(rawNum.replace(',', '.'));
    if (suffix === 'rb' || suffix === 'ribu' || suffix === 'k') {
      found.push(Math.round(num * 1000));
    } else if (suffix === 'jt' || suffix === 'juta') {
      found.push(Math.round(num * 1000000));
    } else if (num >= 500) {
      found.push(Math.round(num));
    }
  }

  // Catch Indonesian word amounts ending in ribu/juta
  const wordRegex = /\b((?:(?:seribu|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|belas|puluh|seratus|ratus)\s+){0,4}(?:seribu|ribu|juta))\b/gi;
  for (const m of lower.matchAll(wordRegex)) {
    const val = parseIndonesianNumberPhrase(m[1]);
    if (val && val >= 500) found.push(Math.round(val));
  }

  return [...new Set(found)];
}

export function matchCustomer(text, customers, customerIdOverride = null) {
  if (customerIdOverride) {
    const exact = customers.find((c) => c.id === customerIdOverride);
    if (exact) return { status: 'matched', customer: exact, candidates: [exact] };
  }

  const lower = ` ${text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ')} `;

  // Check full names first (most specific)
  const fullMatches = customers.filter((c) => {
    const full = c.name.toLowerCase();
    return lower.includes(` ${full} `) || lower.includes(` ${full.replace(/^(pak|bu|ibu)\s+/, '')} `);
  });
  if (fullMatches.length === 1) {
    return { status: 'matched', customer: fullMatches[0], candidates: fullMatches };
  }
  if (fullMatches.length > 1) {
    return { status: 'ambiguous', customer: null, candidates: fullMatches };
  }

  // Check short names / first names
  const shortMatches = customers.filter((c) => {
    const short = (c.short_name || c.name.split(' ')[0]).toLowerCase();
    const regex = new RegExp(`\\b${short}\\b`, 'i');
    return regex.test(lower);
  });
  if (shortMatches.length === 1) {
    return { status: 'matched', customer: shortMatches[0], candidates: shortMatches };
  }
  if (shortMatches.length > 1) {
    return { status: 'ambiguous', customer: null, candidates: shortMatches };
  }

  return { status: 'none', customer: null, candidates: [] };
}

function extractProductItems(text, products) {
  const lower = text.toLowerCase();
  const matchedItems = [];
  const usedProductIds = new Set();

  for (const product of products) {
    const sortedAliases = [...(product.aliases || []), product.name.toLowerCase()].sort((a, b) => b.length - a.length);
    for (const alias of sortedAliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const idx = lower.search(new RegExp(`\\b${escaped}\\b`, 'i'));
      if (idx === -1 || usedProductIds.has(product.id)) continue;

      // Look after the alias first: e.g. "beras lima kilo", "minyak 2 liter"
      const afterSlice = lower.slice(idx + alias.length, idx + alias.length + 32);
      const afterMatch = afterSlice.match(/^\s*([a-z0-9.,]+(?:\s+[a-z0-9.,]+){0,2})/i);
      let quantity = null;
      if (afterMatch) {
        const candidate = afterMatch[1];
        const qtyVal = parseIndonesianNumberPhrase(candidate);
        if (qtyVal !== null && qtyVal > 0 && qtyVal < 500) {
          quantity = qtyVal;
        }
      }

      // If not found after, look immediately before: e.g. "5 kg rice", "2 botol minyak"
      if (quantity === null) {
        const beforeSlice = lower.slice(Math.max(0, idx - 24), idx);
        const beforeMatch = beforeSlice.match(/(\d+(?:[.,]\d+)?|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:kg|kilo|kilogram|l|liter|liters|sachet|pack|packs|bungkus|botol)?\s*$/i);
        if (beforeMatch) {
          const qtyVal = parseIndonesianNumberPhrase(beforeMatch[1]);
          if (qtyVal !== null && qtyVal > 0 && qtyVal < 500) {
            quantity = qtyVal;
          }
        }
      }

      usedProductIds.add(product.id);
      matchedItems.push({
        product_id: product.id,
        name: product.name,
        quantity: quantity !== null ? quantity : null,
        unit: product.unit,
        unit_price: product.unit_price,
      });
      break;
    }
  }

  return matchedItems;
}

export function extractTransaction(ledger, inputText, overrides = {}) {
  const sourceText = String(inputText || '').trim();
  if (!sourceText) {
    return {
      status: 'needs_clarification',
      reason: 'empty_input',
      question: 'Please speak or type a transaction (sale, payment, or stock addition).',
      source_text: '',
    };
  }

  const lower = sourceText.toLowerCase();
  const isStockAddition = /\b(tambah\s+stok|restock|stok\s+masuk|add\s+stock|stock\s+addition|masuk\s+stok|kulakan)\b/i.test(lower);
  const isDebtPayment = !isStockAddition && /\b(bayar\s+utang|bayar\s+hutang|cicil\s+utang|lunasin|lunasi|pelunasan|pay\s+debt|paid\s+.*debt|debt\s+payment|bayar\s+cicilan)\b/i.test(lower);
  const explicitlyCash = /\b(tunai|cash|lunas|paid in full|kontan)\b/i.test(lower);
  const explicitlyCredit = /\b(utang|hutang|ngutang|bon|kasbon|kredit|credit|owe|sisanya\s+utang|sisanya\s+ngutang)\b/i.test(lower);

  const amountOverride = overrides.amountOverride ? Number(overrides.amountOverride) : null;
  const customerMatch = matchCustomer(sourceText, ledger.customers, overrides.customerIdOverride || null);

  // 1) Stock addition
  if (isStockAddition) {
    const items = extractProductItems(sourceText, ledger.products);
    if (items.length === 0) {
      return {
        status: 'needs_clarification',
        reason: 'missing_item',
        question: 'Which product are you adding stock for (e.g., Beras, Minyak Goreng, Gula, Telur)?',
        candidates: ledger.products.map((p) => ({ id: p.id, name: p.name })),
        source_text: sourceText,
      };
    }

    const missingQty = items.some((i) => i.quantity === null);
    if (missingQty && !overrides.quantityOverride) {
      return {
        status: 'needs_clarification',
        reason: 'missing_quantity',
        question: `How many ${items[0].unit} of ${items[0].name} did you add?`,
        source_text: sourceText,
      };
    }

    const normalizedItems = items.map((i) => ({
      ...i,
      quantity: i.quantity !== null ? i.quantity : Number(overrides.quantityOverride || 1),
      subtotal: 0,
    }));

    return {
      status: 'ready_for_confirmation',
      proposal: {
        type: 'stock_addition',
        customer_id: null,
        customer_name: null,
        items: normalizedItems,
        item: normalizedItems.map((i) => `${i.name} (${i.quantity} ${i.unit})`).join(', '),
        quantity: normalizedItems.reduce((s, i) => s + Number(i.quantity), 0),
        total_amount: 0,
        paid_amount: 0,
        debt_amount: 0,
        note: 'Inventory restock — stock count increases on confirmation.',
        calculation_note: 'No money record charged; updates local stock only.',
        source_text: sourceText,
      },
    };
  }

  // Ambiguous customer check (required for sale & debt payment)
  if (customerMatch.status === 'ambiguous') {
    return {
      status: 'needs_clarification',
      reason: 'ambiguous_customer',
      question: `Which customer do you mean: ${customerMatch.candidates.map((c) => c.name).join(' or ')}?`,
      candidates: customerMatch.candidates.map((c) => ({ id: c.id, name: c.name, note: c.note })),
      source_text: sourceText,
    };
  }

  // 2) Debt payment without a new purchase
  if (isDebtPayment) {
    if (customerMatch.status === 'none') {
      const debtors = getCustomerDebts(ledger);
      return {
        status: 'needs_clarification',
        reason: 'missing_customer',
        question: 'Which customer is paying their debt?',
        candidates: debtors.map((d) => ({
          id: d.customer_id,
          name: d.customer_name,
          note: `Owes ${formatIDR(d.outstanding_amount)}`,
        })),
        source_text: sourceText,
      };
    }

    const paidAmount = amountOverride
      || parseAmountNearKeyword(sourceText, ['bayar\\s+utang', 'bayar\\s+hutang', 'cicil\\s+utang', 'bayar', 'paid', 'pay'])
      || extractAllAmounts(sourceText)[0]
      || null;

    if (!paidAmount) {
      return {
        status: 'needs_clarification',
        reason: 'missing_amount',
        question: `How much did ${customerMatch.customer.name} pay in Rupiah (Rp)?`,
        source_text: sourceText,
      };
    }

    const currentDebt = getCustomerDebts(ledger).find((d) => d.customer_id === customerMatch.customer.id);
    const owedBefore = currentDebt ? currentDebt.outstanding_amount : 0;
    const owedAfter = Math.max(0, owedBefore - paidAmount);

    return {
      status: 'ready_for_confirmation',
      proposal: {
        type: 'debt_payment',
        customer_id: customerMatch.customer.id,
        customer_name: customerMatch.customer.name,
        items: [],
        item: 'Debt payment',
        quantity: 1,
        total_amount: 0,
        paid_amount: paidAmount,
        debt_amount: 0,
        note: `Reduces existing debt from ${formatIDR(owedBefore)} to ${formatIDR(owedAfter)}.`,
        calculation_note: `Previous balance: ${formatIDR(owedBefore)} − payment ${formatIDR(paidAmount)} = ${formatIDR(owedAfter)} remaining.`,
        source_text: sourceText,
      },
    };
  }

  // 3) Sale (cash or partial credit)
  const items = extractProductItems(sourceText, ledger.products).map((i) => ({
    ...i,
    quantity: i.quantity !== null ? i.quantity : 1,
    subtotal: Math.round((i.quantity !== null ? i.quantity : 1) * i.unit_price),
  }));

  const computedTotalFromItems = items.reduce((s, i) => s + i.subtotal, 0);
  const allAmounts = extractAllAmounts(sourceText);

  const paidFromKeyword = parseAmountNearKeyword(sourceText, ['bayar\\s+tunai', 'bayar', 'dp', 'cash', 'paid', 'tunai', 'baru\\s+bayar']);
  const debtFromKeyword = parseAmountNearKeyword(sourceText, ['utang', 'hutang', 'ngutang', 'sisa(?:nya)?', 'credit', 'owe']);
  const totalFromKeyword = parseAmountNearKeyword(sourceText, ['total(?:nya)?', 'harga(?:nya)?', 'seharga']);

  let totalAmount = amountOverride && items.length === 0
    ? amountOverride
    : (totalFromKeyword || (computedTotalFromItems > 0 ? computedTotalFromItems : null));

  let paidAmount = null;
  let debtAmount = null;
  let calculationNote = '';

  if (!totalAmount && allAmounts.length === 0) {
    return {
      status: 'needs_clarification',
      reason: 'missing_amount',
      question: 'I did not catch the total amount or a known shop item. How much is the transaction in Rupiah (Rp)?',
      source_text: sourceText,
    };
  }

  if (!totalAmount && allAmounts.length > 0) {
    if (explicitlyCredit && debtFromKeyword && paidFromKeyword) {
      paidAmount = paidFromKeyword;
      debtAmount = debtFromKeyword;
      totalAmount = paidAmount + debtAmount;
      calculationNote = `Total inferred from paid ${formatIDR(paidAmount)} + debt ${formatIDR(debtAmount)}.`;
    } else if (explicitlyCredit && !paidFromKeyword) {
      totalAmount = allAmounts[0];
      paidAmount = 0;
      debtAmount = totalAmount;
      calculationNote = 'No cash payment mentioned; full amount recorded as credit.';
    } else {
      totalAmount = allAmounts[0];
      paidAmount = totalAmount;
      debtAmount = 0;
      calculationNote = 'Recorded as cash sale from stated amount.';
    }
  } else {
    // We have a totalAmount (usually from recognized products × unit price)
    if (paidFromKeyword !== null && debtFromKeyword !== null && (paidFromKeyword + debtFromKeyword) === totalAmount) {
      paidAmount = paidFromKeyword;
      debtAmount = debtFromKeyword;
      calculationNote = 'Matched item total, paid amount, and debt amount.';
    } else if (explicitlyCredit && paidFromKeyword !== null) {
      paidAmount = Math.min(paidFromKeyword, totalAmount);
      debtAmount = Math.max(0, totalAmount - paidAmount);
      calculationNote = `Item price ${formatIDR(totalAmount)} − paid ${formatIDR(paidAmount)} = ${formatIDR(debtAmount)} remaining debt.`;
    } else if (explicitlyCredit && debtFromKeyword !== null) {
      debtAmount = Math.min(debtFromKeyword, totalAmount);
      paidAmount = Math.max(0, totalAmount - debtAmount);
      calculationNote = `Item price ${formatIDR(totalAmount)} − debt ${formatIDR(debtAmount)} = ${formatIDR(paidAmount)} paid.`;
    } else if (explicitlyCredit) {
      paidAmount = 0;
      debtAmount = totalAmount;
      calculationNote = `Credit sale using catalog unit price (${formatIDR(totalAmount)}).`;
    } else if (explicitlyCash || paidFromKeyword !== null) {
      paidAmount = paidFromKeyword !== null ? paidFromKeyword : totalAmount;
      if (paidAmount < totalAmount) {
        debtAmount = totalAmount - paidAmount;
        calculationNote = `Partial cash paid (${formatIDR(paidAmount)}); remaining ${formatIDR(debtAmount)} flagged as debt.`;
      } else {
        debtAmount = 0;
        calculationNote = `Cash sale using catalog price (${formatIDR(totalAmount)}).`;
      }
    } else if (items.length > 0 && allAmounts.length === 0) {
      // Clear item + qty without "utang": assume cash sale but flag clearly on confirmation card
      paidAmount = totalAmount;
      debtAmount = 0;
      calculationNote = `Calculated from catalog unit price (${formatIDR(totalAmount)}). Please confirm before saving.`;
    } else {
      paidAmount = totalAmount;
      debtAmount = 0;
      calculationNote = 'Cash sale extracted from text.';
    }
  }

  // Require customer for credit transactions
  if (debtAmount > 0 && customerMatch.status === 'none') {
    return {
      status: 'needs_clarification',
      reason: 'missing_customer',
      question: 'Who is taking this purchase on credit?',
      candidates: ledger.customers.map((c) => ({ id: c.id, name: c.name })),
      source_text: sourceText,
    };
  }

  return {
    status: 'ready_for_confirmation',
    proposal: {
      type: 'sale',
      customer_id: customerMatch.customer ? customerMatch.customer.id : null,
      customer_name: customerMatch.customer ? customerMatch.customer.name : 'Walk-in customer',
      items,
      item: items.length > 0
        ? items.map((i) => `${i.name} (${i.quantity} ${i.unit})`).join(', ')
        : 'Unspecified shop item',
      quantity: items.length > 0 ? items.reduce((s, i) => s + Number(i.quantity), 0) : 1,
      total_amount: totalAmount,
      paid_amount: paidAmount,
      debt_amount: debtAmount,
      note: debtAmount > 0 ? 'Partial payment with remaining customer debt.' : 'Cash sale.',
      calculation_note: calculationNote,
      source_text: sourceText,
    },
  };
}
