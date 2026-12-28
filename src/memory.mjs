import { dateKey, formatIDR, getCustomerDebts, getLowStockProducts } from './ledger.mjs';
import { searchMemory } from './connectors.mjs';
import { matchCustomer } from './parser.mjs';

export async function answerShopQuestion(ledger, questionText, { simulateFailure = false } = {}) {
  const question = String(questionText || '').trim();
  if (!question) {
    return {
      intent: 'empty',
      answer: 'Ask a question about overdue debts, low stock, or a customer history.',
      rows: [],
      sources: [],
      pinecone: { usedPinecone: false, hits: [], error: null },
    };
  }

  const lower = question.toLowerCase();

  // Always run semantic recall via Pinecone in parallel where helpful (never as source of truth for amounts)
  const pineconeResult = await searchMemory(question, 5, { simulateFailure });

  const isDebtQuery = /\b(utang|hutang|owe|owed|owing|overdue|seminggu|week|credit|debt|tagih)\b/i.test(lower);
  const asksOverWeek = /\b(seminggu|7\s*hari|lebih\s+dari|more\s+than\s+a?\s*week|over\s+7\s+days|old\s+debt|lama)\b/i.test(lower);
  const isLowStockQuery = /\b(stok|stock|habis|menipis|low|sisa|remaining|left|beras|rice|minyak|oil|gula|sugar|telur|egg|kopi|coffee|mie|noodle)\b/i.test(lower);
  const customerMatch = matchCustomer(question, ledger.customers);

  // 1) Overdue debt query (must cite deterministic ledger records & dates)
  if (isDebtQuery) {
    const allDebts = getCustomerDebts(ledger);
    const matching = asksOverWeek ? allDebts.filter((d) => d.older_than_week) : allDebts;

    if (matching.length === 0) {
      return {
        intent: asksOverWeek ? 'overdue_debt_week' : 'all_debts',
        answer: asksOverWeek
          ? 'No customer has unpaid debt older than 7 days in the current ledger.'
          : 'All customer accounts are settled with zero unpaid debt.',
        rows: [],
        sources: [],
        pinecone: pineconeResult,
      };
    }

    const totalOutstanding = matching.reduce((s, d) => s + d.outstanding_amount, 0);
    const names = matching.map((d) => `${d.customer_name} (${formatIDR(d.outstanding_amount)}, ${d.days_overdue} days ago)`).join('; ');
    const sources = [];
    const rows = [];

    for (const debt of matching) {
      const oldestDate = debt.oldest_debt_date ? dateKey(debt.oldest_debt_date) : 'unknown';
      rows.push({
        type: 'debt',
        customer_id: debt.customer_id,
        title: debt.customer_name,
        amount: debt.outstanding_amount,
        amount_formatted: formatIDR(debt.outstanding_amount),
        date: oldestDate,
        days_overdue: debt.days_overdue,
        older_than_week: debt.older_than_week,
        source_ids: debt.source_ids,
        note: debt.note,
      });

      for (const tx of debt.debt_transactions) {
        sources.push({
          id: tx.id,
          date: dateKey(tx.created_at),
          type: tx.type,
          summary: `${tx.customer_name}: ${tx.item} (debt ${formatIDR(tx.debt_amount)})`,
          source_text: tx.source_text,
        });
      }
      for (const tx of debt.payment_transactions) {
        sources.push({
          id: tx.id,
          date: dateKey(tx.created_at),
          type: tx.type,
          summary: `${tx.customer_name}: debt payment ${formatIDR(tx.paid_amount)}`,
          source_text: tx.source_text,
        });
      }
    }

    return {
      intent: asksOverWeek ? 'overdue_debt_week' : 'all_debts',
      answer: asksOverWeek
        ? `${matching.length} customer${matching.length > 1 ? 's have' : ' has'} owed money for more than 7 days (${formatIDR(totalOutstanding)} total): ${names}.`
        : `${matching.length} customer${matching.length > 1 ? 's have' : ' has'} unpaid debt (${formatIDR(totalOutstanding)} total): ${names}.`,
      rows,
      sources,
      pinecone: pineconeResult,
    };
  }

  // 2) Stock / product quantity query
  if (isLowStockQuery) {
    const mentionedProducts = ledger.products.filter((p) => {
      const terms = [...(p.aliases || []), p.name.toLowerCase()];
      return terms.some((t) => lower.includes(t));
    });

    const targetProducts = mentionedProducts.length > 0
      ? mentionedProducts
      : getLowStockProducts(ledger);

    if (targetProducts.length === 0) {
      return {
        intent: 'low_stock',
        answer: 'All products are above their low-stock threshold.',
        rows: [],
        sources: [],
        pinecone: pineconeResult,
      };
    }

    const summaryList = targetProducts
      .map((p) => `${p.name}: ${p.stock_quantity} ${p.unit} left${p.stock_quantity <= p.low_stock_threshold ? ' (LOW)' : ''}`)
      .join('; ');

    const relatedTx = ledger.transactions.filter((tx) =>
      tx.items?.some((item) => targetProducts.some((p) => p.id === item.product_id))
    );

    return {
      intent: mentionedProducts.length > 0 ? 'product_stock' : 'low_stock',
      answer: mentionedProducts.length > 0
        ? `Current stock from the local ledger — ${summaryList}.`
        : `${targetProducts.length} item${targetProducts.length > 1 ? 's are' : ' is'} running low: ${summaryList}.`,
      rows: targetProducts.map((p) => ({
        type: 'stock',
        title: p.name,
        english_name: p.english_name,
        quantity: p.stock_quantity,
        unit: p.unit,
        threshold: p.low_stock_threshold,
        is_low: p.stock_quantity <= p.low_stock_threshold,
        unit_price_formatted: formatIDR(p.unit_price),
      })),
      sources: relatedTx.slice(-6).reverse().map((tx) => ({
        id: tx.id,
        date: dateKey(tx.created_at),
        type: tx.type,
        summary: `${tx.type === 'stock_addition' ? 'Stock added' : tx.customer_name || 'Sale'}: ${tx.item}`,
        source_text: tx.source_text,
      })),
      pinecone: pineconeResult,
    };
  }

  // 3) Customer history query
  if (customerMatch.status === 'matched') {
    const cust = customerMatch.customer;
    const custTx = ledger.transactions
      .filter((tx) => tx.customer_id === cust.id)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const debt = getCustomerDebts(ledger).find((d) => d.customer_id === cust.id);

    if (custTx.length === 0) {
      return {
        intent: 'customer_history',
        answer: `No transactions recorded yet for ${cust.name}.`,
        rows: [],
        sources: [],
        pinecone: pineconeResult,
      };
    }

    const latest = custTx[0];
    const debtLine = debt ? ` Current unpaid debt: ${formatIDR(debt.outstanding_amount)}.` : ' Current unpaid debt: Rp 0.';
    return {
      intent: 'customer_history',
      answer: `${cust.name}'s latest record (${latest.id}, ${dateKey(latest.created_at)}): ${latest.item}, paid ${formatIDR(latest.paid_amount)}.${debtLine}`,
      rows: custTx.map((tx) => ({
        type: 'transaction',
        title: `${tx.id} — ${tx.item}`,
        date: dateKey(tx.created_at),
        amount_formatted: tx.type === 'debt_payment' ? `Paid ${formatIDR(tx.paid_amount)}` : `Total ${formatIDR(tx.total_amount)} (paid ${formatIDR(tx.paid_amount)}, debt ${formatIDR(tx.debt_amount)})`,
        source_ids: [tx.id],
      })),
      sources: custTx.map((tx) => ({
        id: tx.id,
        date: dateKey(tx.created_at),
        type: tx.type,
        summary: `${tx.customer_name}: ${tx.item}`,
        source_text: tx.source_text,
      })),
      pinecone: pineconeResult,
    };
  }

  // 4) Semantic recall fallback hydrated strictly with local ledger records
  const hydratedSources = [];
  const seenIds = new Set();
  for (const hit of pineconeResult.hits || []) {
    if (!hit.source_transaction_id || seenIds.has(hit.source_transaction_id)) continue;
    const tx = ledger.transactions.find((t) => t.id === hit.source_transaction_id);
    if (!tx) continue;
    seenIds.add(tx.id);
    hydratedSources.push({
      id: tx.id,
      date: dateKey(tx.created_at),
      type: tx.type,
      summary: `${tx.customer_name || 'Shop'}: ${tx.item} (score ${hit.score ?? 'n/a'})`,
      source_text: tx.source_text,
    });
  }

  return {
    intent: 'semantic_recall',
    answer: hydratedSources.length > 0
      ? `Found ${hydratedSources.length} related shop record${hydratedSources.length > 1 ? 's' : ''} via semantic recall. All amounts shown come from the local deterministic ledger.`
      : 'No matching shop records were found. Try asking about overdue debts ("Siapa saja yang utangnya lebih dari seminggu?"), low stock ("How much rice is left?"), or a customer ("What did Budi buy last time?").',
    rows: [],
    sources: hydratedSources,
    pinecone: pineconeResult,
  };
}
