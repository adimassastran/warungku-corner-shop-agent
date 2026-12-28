# WarungKu — Corner Shop Agent

> **WarungKu is a voice-first personal agent for small neighborhood shops that still run on memory, notebooks, and informal customer credit.**

In Indonesia, these shops are called *warung*. Similar shops exist everywhere: bodegas, kirana stores, sari-sari stores, and family-run corner shops.

WarungKu listens to the shop owner, structures sales/payments/stock into a deterministic local ledger, remembers customer context in Pinecone, saves daily closing reports to Box, speaks a short closing summary via Deepgram TTS, and drafts polite payment reminders that **always wait for owner approval**.

---

## The Problem

A corner shop owner serves customers while acting as cashier, stock keeper, bookkeeper, and credit manager. Typing every transaction into a POS is slow, so records live in memory or paper notebooks:

- Who still owes money, and since when?
- Which items are running low?
- How much cash should be in the drawer at closing?
- Which reminder is polite enough to send without damaging trust?

WarungKu remembers the notebook, **but the owner keeps the judgment**.

---

## Demo Flow (60–90 seconds)

1. Owner records a transaction by voice (Deepgram STT) or text fallback:
   *"Budi ambil beras lima kilo, bayar tiga puluh ribu, sisanya utang."*
   *(Subtitle: "Budi took 5 kg of rice, paid 30,000, the rest is credit.")*
2. Agent shows the transcript and extracted **confirmation card** (with original source text).
3. Owner confirms before any money record is saved.
4. Owner asks: *"Siapa saja yang utangnya lebih dari seminggu?"*
   *(Subtitle: "Who has owed money for more than a week?")*
5. Agent answers with customer names, amounts, dates, and exact `TX-*` source records.
6. Owner taps **Close the Day**.
7. Agent creates a human-readable closing report through the **Box** connector (deduplicated on unchanged state).
8. Agent plays a short spoken summary (<20s) through **Deepgram TTS** (cached locally), with text fallback.
9. Agent drafts a polite Indonesian payment reminder and **waits for owner edit, approve, or reject** — never sending externally.

---

## Architecture

```text
Owner voice / text (mobile-first web UI)
        |
        v
WarungKu Node.js app on Fly.io Sprite (warungku-agent)
        |
        +-- Deepgram connector (Sprites gateway): STT (nova-3) + cached TTS (aura-2)
        +-- Pinecone connector (Sprites gateway): semantic memory (warungku-memory)
        +-- Box connector (Sprites gateway): closing reports (WarungKu-Demo-Reports/)
        +-- Local Sprite storage (data/ledger.json): deterministic money & stock ledger
        |
        v
Confirmation cards, source-backed answers, approval-gated reminder drafts
```

### Design Choices

- **Deterministic ledger (`data/ledger.json`)** is the single source of truth for money amounts, stock counts, and debt balances.
- **Pinecone** stores semantic recall notes for customers, products, and transactions — **never** authoritative money math.
- **Box** stores durable, human-readable Markdown daily closing reports inside a dedicated demo folder (`WarungKu-Demo-Reports`).
- **Deepgram** handles prerecorded voice-to-text (`nova-3`) and short closing-summary text-to-speech (`aura-2-thalia-en`).
- **Zero raw API keys** in the Sprite, source code, frontend, logs, or Git history — all credentials stay encrypted outside the Sprite behind the Sprites 2 gateway.

---

## Sprites Connectors Used

| Connector | Purpose | Auth Boundary |
| :--- | :--- | :--- |
| **Deepgram** | Indonesian/multilingual STT + short closing TTS | Sprites connector (`api_key` stored outside Sprite) |
| **Pinecone** | Semantic memory notes (`warungku-memory` index) | Sprites connector (`api_key` stored outside Sprite) |
| **Box** | Daily closing reports in `WarungKu-Demo-Reports/` | Sprites connector (`oauth` `root_readwrite` stored outside Sprite) |

---

## Safety & Hardening Rules

1. **No silent money writes**: every transaction requires explicit owner confirmation after previewing source text.
2. **No invented amounts or customers**: ambiguous names or missing amounts trigger one short clarification question.
3. **Source-backed answers**: every debt and stock answer cites deterministic `TX-*` record IDs and dates.
4. **No automatic messaging**: approving a reminder only sets `status: "approved_demo_only"` with `sent: false`.
5. **No leaked secrets or internal endpoints**: connector errors are sanitized; raw gateway URLs and connector IDs are never sent to the browser.
6. **Public-traffic protections**:
   - Audio uploads capped at **1.5 MB** and **25 seconds**, requiring `audio/*` MIME type.
   - Sliding-window rate limits: `60/min` general, `8/10min` STT (`40/hr` global), `20/min` memory query, `5/10min` closing (`20/hr` global), `3/10min` demo reset (`10/hr` global).
   - **Box upload deduplication**: repeated closing clicks on an unchanged ledger reuse the existing Box file reference instead of uploading duplicates.
   - **TTS caching & cap**: repeated spoken summaries serve cached WAV files (capped at 40 files).
   - **Pinecone search cache**: 30s in-memory cache for identical queries, invalidated on write/reset.
7. **Synthetic demo data only**: no real customer names, phone numbers, or shop records.

---

## Cost Controls (Target: Rp0 Out of Pocket)

- **Fly.io Sprite** on Free plan (no card required at creation; sleeps when idle; zero background polling or always-on workers).
- **Zero-dependency Node.js (`v26`)** — fast cold start and minimal memory/CPU footprint.
- **Deepgram** free credit protected by 25s audio cap, 1.5 MB limit, rate limits, text fallback, and local TTS WAV caching.
- **Pinecone** Starter free tier used only for small demo memory notes (plus 30s query cache).
- **Box** free account used only for tiny Markdown closing reports (plus SHA-256 deduplication).

---

## Running Locally & on a Fly.io Sprite

### Local (for inspection/development)

Requires Node.js 20+. Without a Sprites gateway, the app gracefully runs in deterministic local fallback mode.

```bash
node server.mjs
# Open http://localhost:8080
```

### On Fly.io Sprite (recommended)

```bash
fly sprites create -o <your-org> --skip-console warungku-agent
fly sprites use -o <your-org> warungku-agent
tar -czf - server.mjs src public .gitignore | fly sprites exec -- bash -c 'mkdir -p /home/sprite/warungku && tar -xzf - -C /home/sprite/warungku'
fly sprites exec -- sprite-env services create web --restart always --env PORT=8080 --env SPRITE_NAME=warungku-agent -- /bin/sh -lc "cd /home/sprite/warungku && exec node server.mjs"
```

Attach **Deepgram**, **Pinecone**, and **Box** connectors to `warungku-agent` in the Fly.io dashboard (**Organization → Connectors**). Never paste API keys into the Sprite.

---

## Evaluation Results (Phase 2)

| # | Case | Status | Evidence |
| :--- | :--- | :--- | :--- |
| STT | Real Indonesian audio → Deepgram STT | **PASS** | Sent 401 KB WAV clip to `/api/voice/transcribe`; returned `ok: true`, `usedDeepgram: true`, transcript `"Budi ambel deras 5 kilo bayar 30000 sisanya utang."` (numbers exact; minor word drift confirms why transcript review + confirmation card matter). |
| 1 | Clear cash sale | **PASS** | Extracted `total=36000, paid=36000, debt=0`; saved `TX-006`; oil stock decreased `3 → 1`. |
| 2 | Partial payment with debt | **PASS** | Text extracted `total=70000, paid=30000, debt=40000` (rice `8 → 3`), `source_text` preserved; voice STT transcript also entered confirmation flow (`ready_for_confirmation`). |
| 3 | Debt payment without new purchase | **PASS** | Saved `TX-008` (`paid=20000`); Pak Hendra's debt dropped `Rp 36.000 → Rp 16.000`. |
| 4 | Stock addition | **PASS** | Saved `TX-009` (`+10 kg Beras`, `total=0`); rice stock updated `3 → 13`. |
| 5 | Ambiguous customer name | **PASS** | `"Siti"` returned `needs_clarification` (`Siti Aminah` vs `Siti Rahayu`); ledger count unchanged (`9`). |
| 6 | Missing amount | **PASS** | `"Budi bayar utang."` returned `needs_clarification` (`missing_amount`); ledger count unchanged (`9`). |
| 7 | Debt older than 7 days query | **PASS** | Returned 2 overdue customers with 3 `TX-*` source records and 5 live Pinecone recall hits. |
| 8 | Low-stock query | **PASS** | Returned `Minyak Goreng 1 L (1 L)` and `Telur Ayam 1 kg (2 kg)` with source citations. |
| 9 | Connector timeout / failure fallback | **PASS** | Simulated failure returned sanitized STT fallback, local ledger memory answer, and local closing report; zero `sprite.internal` leaks. |
| 10 | Owner edits / approves / rejects reminder | **PASS** | Edit stayed `draft`; approve set `approved_demo_only` (`sent=false`); reject set `rejected` (`sent=false`). |
| 11 | Reset demo data | **PASS** | Restored 5 baseline transactions and 0 drafts while keeping all 3 connectors connected. |
| 12 | Public URL loads (wake-from-sleep check) | **PASS (sleep note)** | Unauthenticated requests to `https://warungku-agent-capf2.sprites.app/` (`HTTP 200`, 10,765 B, `1.09s`) and `/api/state` (`HTTP 200`, `0.97s`) showed all 3 connectors `connected: true`, baseline 5 transactions, and zero `sprite.internal` leaks. Sprite was already `running` after config update, so idle sleep→wake was not observed immediately. |

---

## Known Limitations

- **Indonesian STT word drift**: accented or noisy audio can transcribe rare Indonesian nouns imperfectly (e.g., `"beras"` → `"deras"`). Mitigated by showing the editable transcript and confirmation card before saving.
- **Deterministic rule-based parser**: handles common Indonesian/English transaction phrases and number words cleanly, but complex multi-sentence freeform stories still benefit from owner review on the confirmation card.
- **Single-shop demo scope**: no multi-shop auth, barcode scanner, payment gateway, or automatic WhatsApp sending (intentionally out of scope).
- **Box OAuth scope**: Sprites Box connector uses `root_readwrite`; mitigate by using a dedicated demo Box account/folder (`WarungKu-Demo-Reports`).
