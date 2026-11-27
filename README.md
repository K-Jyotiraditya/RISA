# Sponsorship Growth Command Center: CampusFest, Bengaluru

**Challenge B: maximise sponsorship cash collected before the festival.**
Candidate: Jyotiraditya Kalepu

| Deliverable | Where |
|---|---|
| 3-slide strategy (PDF) | [`deliverables/Strategy-3-slides.pdf`](deliverables/Strategy-3-slides.pdf). Also live in the app under **Strategy · 3 slides**, computed from the same model. |
| Working product | This repo: React + TypeScript web app with dashboard, campaign/deal/task management and an embedded AI analyst. Run it locally (below) or deploy to Vercel. |
| README | This file: research, assumptions, calculations, data, prioritization, setup, tools, testing, limitations. |

The north star is **cash in the bank before the fest opens (12 Apr 2025, 10:00 IST), net of TDS**. Signed deals, verbal commitments and in-kind value do not count.

---

## 1. Quick start

Requirements: Node 20+ (tested on Node 24), npm. Python 3 with pandas is needed only to re-extract the workbook.

```bash
npm install
npm run dev            # http://localhost:5173 (app + /api/copilot on one server)
npm test               # 21 engine + analyst tests
npm run build          # production bundle in dist/
```

**Optional: Claude-powered analyst mode.** Copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY`. Without a key, the analyst runs in **offline mode**, a deterministic analyst over the same tools (section 7). For a one-off test, paste a key into the analyst's ⚙ panel instead; it is kept in `sessionStorage`, sent only to this app's own `/api/copilot` proxy, and never stored server-side.

**Re-extract the dataset** (only if the workbook changes): `npm run extract` reads `Sponsor Dataset.xlsx` and writes `src/data/source.json`. Rows are copied raw, including the import-retry duplicates; the engine does the cleaning.

**Regenerate the slide PDF:** with `npm run dev` running, run `npm run slides:pdf`. This uses headless Edge or Chrome and writes `deliverables/Strategy-3-slides.pdf`. You can also open Strategy and click **Print / save as PDF**.

**Deploy (Vercel):** import the repo; `vercel.json` sets the Vite build (`npm run build` → `dist/`) and the serverless function `api/copilot.ts` (60 s max duration). Set `ANTHROPIC_API_KEY` in the project's environment variables to enable Claude mode. With no key the deployed app still works fully in offline-analyst mode. Routing is hash-based, so no rewrites are needed.

---

## 2. City choice: Bengaluru

| | Claim | Type |
|---|---|---|
| Sponsor density | ~57 of India's 131 unicorns (44%) are Bengaluru-based ([Bengaluru Innovation Report 2026, KDEM & 3one4 Capital, via YourStory](https://yourstory.com/2026/11/bengaluru-leads-india-in-ai-startup-funding-innovation-report-2026)). Hurun's 2025 report, which uses a narrower definition, also ranks Bengaluru first ([CIOL](https://www.ciol.com/startups/11-startups-enter-unicorn-club-in-2025-bengaluru-leads-hurun-report-10472486)). | Sourced |
| Audience density | Bengaluru Urban has more colleges than any district in India: 1,106 in AISHE 2021-22 ([South First / PTI](https://thesouthfirst.com/pti/karnataka-has-3rd-highest-number-of-colleges-in-india-aishe-report/)). Karnataka has the highest college density: 69 per lakh people aged 18–23, AISHE 2023-24 ([Deccan Herald](https://www.deccanherald.com/education/karnataka-continues-to-record-highest-college-density-in-india-past-5-years-aishe-report-4067791)). | Sourced |
| Cash velocity | Founder- and CMO-led startup brands decide in days. In the dataset, proposal → signed averages **5.1 days**. | Dataset |
| vs Mumbai | Mumbai has bigger FMCG, BFSI and media budgets, but corporate procurement (vendor codes, POs, 30–60 day terms) pushes cash past fest day. For a cash-before-fest metric, velocity beats budget size. | Assumption |
| TDS | Event sponsorship is treated as an advertising contract under Sec. 194C, with 2% TDS for a non-individual payee ([ClearTax](https://cleartax.in/s/tds-on-advertisement); [Taxscan on ITAT ruling](https://www.taxscan.in/2-tds-u-s-194c-deductible-on-advertisement-charges-itat/128405)). Modelled as 2% withheld from every receipt; verify with the fest's CA. | Sourced + assumption |

**Sponsor archetypes and selection criteria.** Average confirmed value by industry comes from the dataset: Mobility ₹98K, Food & beverage ₹92K, Consumer products ₹90K, Education ₹88K, Media ₹71K. Fintech/payments is added as a new archetype (assumption: no data). A brand is selected only if it can pay a 50% advance within 15 days, has a ticket of at least ₹50K, can be reached through a warm path, and can activate on campus without new infrastructure.

---

## 3. The data

### 3.1 What the provided dataset contains (sourced, synthetic)
`Sponsor Dataset.xlsx` covers CampusFest 2025: 180 brands, 270 contacts, 6 acquisition campaigns, 953 interaction rows (950 unique), 434 qualification versions (433 unique), 58 opportunities, 230 stage versions (228 unique), 2 target versions and 3 activations. Records span 15 Jan – 20 Apr 2025; the fest runs 12–13 Apr.

The engine follows the workbook's source guidance exactly:
- **De-duplication.** Identical rows with the same stable ID (`interaction_id`, `history_id`) are import retries: 3 + 1 + 2 rows are removed. Same-ID rows with different payloads would be counted as conflicts; there are none.
- **As-of snapshots.** A selected date means the end of that day in IST. Every metric is computed only from records at or before the cutoff, so later responses or outcomes never leak into earlier snapshots. The operating-date control replays any day.
- **Latest full-state version.** For each brand (qualification) and each opportunity (stage, value, owner), the latest version at or before the cutoff is used. Histories are never summed.
- **Populations stay separate.** Outreach attempts, contacts, responding brands, qualified brands and confirmed partnerships are different populations. A positive reply is not qualification.
- **Attribution.** Brand-level stages use the campaign on the brand's latest qualification version. Opportunity stages use the opportunity's originating campaign, which later channel overlap never overwrites.
- **Targets are versioned.** "Sponsor launch plan" applies from 15 Jan (40 qualified / 20 confirmed). "Sponsor revised plan" applies from 15 Mar (55 / 28).

The engine's numbers were cross-checked against an independent pandas profile:
- latest qualification at 20 Apr: 63 dormant, 60 qualified, 28 engaged, 21 unqualified, 8 unreviewed
- stages: 24 confirmed, 8 negotiating, 7 lost, 6 each in prospecting, contacted and proposal_sent, 1 withdrawn
- confirmed value: ₹20.0L cash + ₹2.4L in-kind

These checks are encoded as tests in `src/engine/engine.test.ts`.

### 3.2 What is simulated, and why (labelled `sim` everywhere)
The dataset has **no payment, spend or budget data**, and states that "any partnership value … is not proof of bank receipt." Challenge B is about cash, so the app adds a clearly separated planning layer (`src/engine/enrichment.ts`). It is generated deterministically from the source rows, so the baseline is reproducible:

- **Collections ledger (42 invoices).** Each confirmed cash deal gets:
  - a 50% advance, invoiced the day after confirmation and due 15 days later;
  - a 50% balance, invoiced at T-14 (or 2 days after confirmation, if later) and due at T-3.

  Payment behaviour is drawn deterministically from the opportunity ID: 55% prompt, 25% late, 12% procurement-delayed, 8% stuck. Deals over ₹1.5L pay 5 days slower. Receipts later than the last recorded day (20 Apr) are left unpaid. A deal that is withdrawn after confirmation has its invoices voided. Receipts are net of 2% TDS.
- **Budgets and spend.** Each campaign has a budget, a committed spend that accrues pro-rata across its planned window, team hours, a status and a priority. The total budget is ₹3.25L.
- **Two planned campaigns.** SC07 Cash Acceleration Desk (S3) and SC08 Category Exclusivity Bids (S4). Neither has deal records, so neither is credited with any.
- **Ten seeded tasks** linked to real campaigns and deals; owners come from the dataset's team.

### 3.3 Assumptions (labelled `assump`, editable in Decide)
Strategy funnel parameters, cash targets, stage win probabilities, timing assumptions, Scale/Iterate/Stop thresholds and the ₹400/hour cost of team time. Section 4 lists them.

### 3.4 How the dataset is used
The provided records are used in two ways:
1. **As evidence** to calibrate the plan. The slides call this "the 2025 cycle."
2. **As live working data** in the command center. You can replay it by date and edit it, to show how the plan's targets, thresholds, decision queue and analyst behave on real records.

The dashboard therefore shows the 2025 machine measured against the plan's targets: ₹12.2L collected against a ₹33L base on fest eve. That gap is what the strategy is designed to close. The default operating date is **11 Apr 2025** (fest eve), the last day pre-fest cash can still move. The date presets jump to launch, T-6w, the target revision, T-14, fest eve and the last recorded day.

---

## 4. Funnel math and targets (Slide 1)

### 4.1 Funnel definitions
| Stage | Definition | Unit |
|---|---|---|
| Prospects | brands in sponsorship research (created on or before the cutoff) | brands |
| Conversations | brands with a two-way signal: positive or neutral reply, meeting booked or held, or web-inbound submission | brands |
| Proposals | opportunities whose history reached `proposal_sent`, `negotiating` or `partner_confirmed` | opportunities |
| Signed | opportunities whose latest stage is `partner_confirmed` | opportunities |
| Cash collected (pre-fest) | simulated receipts, net of TDS, dated before 12 Apr 10:00 IST | ₹ |

### 4.2 Observed 2025 funnel (dataset, as of fest eve)
180 prospects → 102 conversations (**56.7%**, 8.2 days) → 46 proposals (**45.1%**, 11.0 days) → 24 signed (**52.2%**, 5.1 days): 20 cash deals worth ₹20.0L plus 4 in-kind worth ₹2.4L → **₹12.2L** collected pre-fest (simulated; 61% of signed cash; 11.7 days from signing to first cash). End to end the cycle takes about 36 days, which is why prospecting closes at T-6w.

The signal that drives the strategy, from the dataset:

| Channel group | Proposals | Signed |
|---|---|---|
| Warm intros + creator referrals | 18 | 17 |
| Inbound form | 7 | 7 |
| Cold email, LinkedIn and revival | 21 | 0 that held (O006 was confirmed, then withdrawn) |

The cold channels still hold ₹14.4L of open pipeline that has been stalled for 30–58 days.

### 4.3 Strategy funnel model (`src/engine/model.ts`)
For each strategy:
```
prospects   = min(maxProspects, budget / costPerProspect)
signed      = prospects × convRate × proposalRate × closeRate
contracted  = signed × avgDeal
cash        = contracted × min(0.98, collectRate + deskUplift)
```
S3, the Cash Desk, adds no deals. It adds percentage points of collection to every other strategy, scaled by how much of its budget is funded. To avoid double counting, each strategy's **contribution** is its cash without the desk, and S3's contribution is the uplift. The contributions sum exactly to the total.

**Base case**

| Strategy | Budget | Prospects | Conv. | Proposal | Close | Avg deal | Collect | Signed | Contracted | Contribution |
|---|---|---|---|---|---|---|---|---|---|---|
| S1 Warm Network Engine | ₹80K | 60 | 85% | 60% | 65% | ₹1.0L | 80% | 19.9 | ₹19.9L | ₹15.9L |
| S2 Inbound Fast-Track Packages | ₹50K | 35 | 90% | 50% | 80% | ₹80K | 85% | 12.6 | ₹10.1L | ₹8.57L |
| S3 Cash Acceleration Desk | ₹40K | — | — | — | — | — | +10 pts | — | — | ₹3.80L |
| S4 Anchor & Category Exclusivity | ₹60K | 12 | 50% | 60% | 35% | ₹6.0L | 55% | 1.26 | ₹7.56L | ₹4.16L |
| S5 Cold Outbound Sprint | ₹45K | 80 | 30% | 35% | 10% | ₹60K | 70% | 0.84 | ₹0.50L | ₹0.35L |
| **Total** | **₹2.75L** | **187** | | | | | **86%** | **34.6** | **₹38.0L** | **₹32.8L → target ₹33L** |

**Stretch case.** The same structure with a ₹2.90L budget, S1 at 71 prospects / 70% close / ₹1.05L, S2 at 42 prospects / 85% close, S4 at 40% close and ₹6.5L, and a +12 point desk uplift. That gives 43.7 signed, **₹50.2L** contracted and **₹44.5L** cash, an 89% realization.

**Why believe the base.** Base is 2.7× the 2025 pre-fest cash and 1.9× its contracted cash, using 85% of the budget and 654 of 720 team hours (4 owners × 15 h/week × 12 weeks).
- The close rates are haircuts on observed evidence: warm and inbound proposals closed 96% in 2025; the plan assumes 65–80%.
- The riskiest assumption is volume: 95 warm and inbound prospects against 44 in 2025. S1's week-2 test checks it.
- Realization rises from 61% to 86% only because payment terms are fixed before signature (S3).

Targets round to the nearest ₹50K: base **₹33L**, stretch **₹44.5L**.

### 4.4 Projection of pre-fest cash (Measure KPI)
`projected = collected + Σ expected receivables + Σ expected pipeline cash`
- Receivable due before the fest: amount × (1 − TDS) × 0.85, or × 0.5 if the invoice is already overdue.
- Open cash deal: value × stage probability × time factor × 0.85 × (1 − TDS).
  - Stage probabilities: 10% prospecting, 20% contacted, 35% proposal sent, 55% negotiating.
  - Time factor = clamp((days to fest − days to close from stage) / 12 days invoice-to-cash, 0, 1).
  - Days to close from stage come from the dataset's mean stage dwell: 12 / 10 / 7 / 3.
  - The probability is halved for deals stalled longer than 14 days.
- After the fest opens, the projection equals actual pre-fest cash.

### 4.5 Variance drivers (Diagnose)
`Cash = prospects × conversation × proposal × close × avg deal × realization`. Actual-to-date is compared with plan-to-date: the model base, with volume time-phased linearly from 15 Jan to opening. The comparison uses **sequential substitution**, replacing one factor at a time in that order, so the driver effects sum exactly to the gap. On fest eve the gap is −₹20.4L. Close rate contributes −₹6.9L, realization −₹5.0L, proposal rate −₹3.9L, conversation rate −₹1.8L, deal size −₹1.7L and volume −₹1.1L.

---

## 5. Prioritization and bets (Slide 2)

**RACE (Risk-Adjusted Cash Efficiency)** = (pre-fest cash contribution × confidence) ÷ (budget + team hours × ₹400)

Confidence measures evidence strength: 0.85 where the dataset shows the mechanism working, 0.3–0.35 where it shows it failing or says nothing.

| Rank | Strategy | Contribution | Cost (budget + hours) | RACE | Bet |
|---|---|---|---|---|---|
| 1 | Warm Network Engine | ₹15.9L | ₹80K + 210h | 8.25 | **Double down** |
| 2 | Inbound Fast-Track Packages | ₹8.57L | ₹50K + 100h | 7.14 | **Scale** |
| 3 | Cash Acceleration Desk | +₹3.80L | ₹40K + 80h | 3.17 | **Must-do** (protects the north star) |
| 4 | Anchor & Category Exclusivity | ₹4.16L | ₹60K + 144h | 1.24 | **Gated test**: ≥ 3 bidders by T-8w and 1 LOI by T-6w, or stop |
| 5 | Cold Outbound Sprint | ₹0.35L | ₹45K + 120h | 0.11 | **Deprioritize**: one LinkedIn sprint, bulk email stops |

**Rejected:**
- In-kind barter: ₹2.4L in 2025 and zero cash.
- Pay-per-performance retainers and ticket revenue share: the cash lands after the fest.
- A second anchor before the first LOI.

**Overlap rule:** one brand, one owner, one offer. Large inbound brands route to S4, never to both S2 and S4.

---

## 6. Scale / Iterate / Stop (Slide 3) and the decision queue

Campaign-level rules are evaluated on live data at every snapshot (`src/engine/metrics.ts → evaluate`):

| Verdict | Rule (defaults, editable in Decide → Targets & thresholds) |
|---|---|
| **Stop** | ≥ 5 proposals with < 20% signed · or ≥ 40 touches with < 15% conversation rate · or ≥ 50% of budget spent with contracted cash < 1× spend (and ≥ 3 proposals) |
| **Scale** | ≥ 3 signed and ≥ 50% proposal → signed and contracted cash ≥ 10× spend |
| **Iterate** | > 30% of open deals stalled > 7 days (with ≥ 3 open), or signed but below the scale line |
| **Hold** | fewer than 5 proposals (not enough evidence) |
| Cash desk (S3) | **Scale** if advance clearance by due date ≥ 70%; **Iterate** if 50–70% or any invoice > 7 days overdue; **Escalate** if < 50% |
| Anchor (S4) | **Stop** if nothing is recorded by the T-6w LOI gate |
| Program | Coverage alarm if projected pre-fest cash < 80% of base at T-21 or later |

The **decision queue** turns every crossing into a card with evidence, a recommendation and the concrete actions. **Apply** commits all of them in one logged change, for example: stop campaign + move its unspent budget to the best scaling campaign, collection tasks for overdue invoices, final-offer tasks for stalled deals.

**Replay proof:** stepping the operating date through the dataset shows Past Conversation Revival crossing its stop line on 20 Feb (T-51d), Brand Discovery Email on 6 Mar (T-37d) and Brand Leader LinkedIn on 20 Mar (T-23d). Acting on those alerts would have freed budget and owner hours for warm channels 7 weeks before the fest.

---

## 7. The product

### 7.1 Workspaces
- **Measure.** KPI strip: cash collected pre-fest against a base/stretch bullet with projection, contracted cash, projected pre-fest cash, weighted pipeline, funnel conversion and remaining budget. It also shows dataset-plan targets, the five-stage funnel (filterable by strategy, campaign and industry), cash over time against the target path, and a campaign table with sortable KPIs and verdicts (click a row for the triggering threshold).
- **Diagnose.** A computed one-line diagnosis, the variance-driver waterfall, signed → cash leakage, stage leakage and dwell, the brand engagement ladder, observed vs assumed rates per strategy, and stalled deals with one-click follow-up tasks.
- **Decide.** The decision queue, the RACE ranking and explicit bets, a scenario and reallocation simulator (base, stretch, or calibrated to live data; edit any rate, deal size or budget; shift budget between strategies; see cash, ROI, budget and team-hour utilization; save as the new base case), and the targets and thresholds editor.
- **Execute.** Full CRUD:
  - *Deals:* stage, value and owner inline; new opportunity with a new or existing brand. Every edit appends a history version dated on the operating date.
  - *Collections:* mark received or undo, edit due dates, add invoices.
  - *Tasks:* board with create, edit, delete and status changes.
  - *Campaigns:* create, edit strategy, owner, status, priority, budget, committed spend and target; delete user-created campaigns.
  - *Change log:* every change, its actor and when.
- **Strategy · 3 slides.** The deck, rendered from the live model and printable to PDF.
- **Data & baseline.** Baseline vs live KPI comparison, data-quality report (duplicates removed, records excluded by the cutoff), export/import of live state as JSON, and reset to baseline.

### 7.2 State design (single source of truth)
- **Baseline.** Provided dataset + generated planning layer. It is rebuilt from `source.json` on every load and frozen, so it is always auditable.
- **Live state.** Baseline plus every change, persisted to `localStorage`, with an append-only **audit log** (actor: user, decision queue or copilot).
- **One mutation path.** Every change goes through `applyAction()` in `src/store/mutations.ts`, which validates the change, applies it immutably, logs it and returns KPI deltas. UI forms, the decision queue and the copilot all use this path, so all analytics recompute from the same state.
- **Event-sourced edits.** Changing a deal's stage appends a new history version dated on the operating date, exactly like the source data. It never overwrites the original row, so time travel stays consistent.
- **Side effects.** Confirming a cash deal creates a 50/50 payment plan. Marking a deal lost or withdrawn voids its open invoices.
- **"vs baseline" toggle.** Shows deltas on the KPI strip and funnel.

### 7.3 Data schema (`src/engine/types.ts`)
`SourceData` mirrors the workbook's tables and field names. `PlanLayer` holds `strategies`, `campaignPlans`, `tranches`, `tasks`, `people`, `assumptions`, `thresholds` and `targets`. `AppState` = `{ source, plan, settings: { asOf, candidateName }, audit, seq }`. App-created rows carry `_origin` (`user` / `copilot` / `seed`) and `_seq`.

---

## 8. Embedded AI Growth Analyst

**Architecture.** The analyst works through **17 tools** that execute in the browser against live state (`src/copilot/tools.ts`, definitions in `toolDefs.ts`):
- **Read:** `get_overview`, `get_funnel`, `get_campaigns`, `get_strategies`, `find_opportunities`, `find_brands`, `count_interactions`, `get_collections`, `diagnose`, `get_decision_queue`, `run_scenario`, `compare_baseline`, `list_tasks`, `get_history`, `data_dictionary`.
- **Arithmetic:** `calculate`.
- **Change:** `propose_action`.

Every read tool accepts `as_of`, resolves fuzzy names (for example "linkedin" → SC03, "Riya" → T01) and reports ambiguity or unknown entities instead of guessing. Every result carries provenance labels: dataset / simulated / assumption.

**Two modes, same tools:**
1. **Claude mode** (when a key is configured). Model `claude-opus-5-5` with adaptive thinking at medium effort, server-side refusal fallback, and prompt caching of the system prompt and tools. The tool loop runs in the browser because the tools need live state. The thin server proxy (`server/copilot.ts`, served by Vite in dev and `api/copilot.ts` on Vercel) makes one Messages API call per iteration, so the key never reaches the client. Conversation history is append-only and returned content (including thinking blocks) is replayed unchanged.
2. **Offline analyst** (default with no key, and the automatic fallback if Claude errors). A deterministic intent router (`src/copilot/localAnalyst.ts`) that:
   - extracts entities and dates ("as of 1 March", "T-14", "last week");
   - calls the same tools and composes the answer only from their results;
   - keeps context for follow-ups ("what about LinkedIn?", "and as of 1 March?", "why?", "yes", "create tasks for these").

**Grounding rules:**
- Every figure comes from a tool result.
- Snapshot dates are always stated.
- Simulated and assumed figures are labelled as such.
- The premise of a question is checked first ("Why was Aster Works lost?" → "it was not lost; it is confirmed").
- Out-of-scope questions get an explicit answer naming what is missing and what the data can say instead. Examples: call transcripts, contact emails, competitor pricing, attendance, actual bank receipts, loss reasons.

**Execution with confirmation.** `propose_action` validates the change with a dry run against live state and shows a preview card with the target, the exact change and the rationale. **Nothing changes until the user clicks Confirm.** Then the change commits through the same mutation path, is logged as `copilot`, and the card shows the KPI deltas. In Claude mode, the confirmation or cancellation is passed back to the model on the next turn.

**A complete workflow to try (offline mode, default date):**
1. "Where do we stand against the cash target?" → ₹12.2L of ₹33L (37%), with projection and provenance.
2. "Why are we behind plan?" → driver table; close rate −₹6.9L is the biggest driver; cold channels 0/21 signed.
3. "what about LinkedIn?" → follow-up resolves to SC03: 8 proposals, 0 signed → Stop.
4. "and as of 1 March?" → the same campaign on 1 Mar: 1 signed (later withdrawn), verdict Iterate. No leakage from later records.
5. "Which campaigns should we stop?" → decision queue with evidence; "yes" → a preview card to stop Brand Discovery Email → **Confirm** → campaign status changes, the log records it, KPIs recompute.
6. "Show overdue invoices" → "create tasks for these" → five collection tasks drafted for confirmation.
7. "What did Beardo say on their last call?" → explicit "the data can't answer that", plus what it can show.
8. Change data, for example mark an overdue invoice received in Execute → Collections, then ask question 1 again: the answer changes.

---

## 9. Testing

- `npm test` runs **21 automated tests** (Vitest):
  - engine numbers cross-checked against pandas: dedupe counts, qualification and stage distributions, target versioning, no as-of leakage;
  - mutations recompute analytics: confirm a deal → +1 signed, + its value; record a payment → cash +98% of the invoice;
  - tool grounding, fuzzy entity resolution and ambiguity errors;
  - `propose_action` does not mutate until confirmed;
  - offline-analyst follow-ups, changed-data answers, abstention, premise checking and date parsing.
- Manual browser tests: every workspace, the decision-queue Apply flow (SC01 stop + ₹4K moved to SC02, logged), copilot confirm flow (task created, persisted, audited), slide layout (all three slides fit the 16:9 frame), and the `/api/copilot` proxy (no key → 503 `not_configured`; invalid key → Anthropic 401 surfaced as a clean error).
- **Not tested end to end:** a live Claude conversation, because no API key was available while building. The request shape type-checks against the official SDK and reaches Anthropic's auth layer. The offline analyst covers the same tools and is the guaranteed path.

---

## 10. Tools, libraries and provenance

- **Built with:** Claude Code (Claude Opus 5.5) as the coding agent, directed and reviewed by me.
- **Runtime:** React 19, TypeScript 5.9, Vite 8, Vitest; `@anthropic-ai/sdk` (server only). TypeScript is pinned to 5.9 because Vercel's function builder needs the TypeScript compiler API, which TypeScript 7 does not expose.
- **Fonts:** Inter and JetBrains Mono (Google Fonts).
- **Built from scratch:** all charts (hand-built SVG/HTML: funnel, cash timeline, waterfall, segmented bar, bar list), the analytics engine, state store, mutation layer, copilot tools, offline analyst, slides and print CSS. No UI or chart libraries and no templates.
- **Data extraction:** `scripts/extract_dataset.py` (pandas, openpyxl).
- **Slide PDF:** headless Microsoft Edge `--print-to-pdf` (`scripts/export_slides_pdf.mjs`).
- **Chart palette:** strategy colours were checked with a colour-vision-deficiency validator. Status colours are reserved for status and always come with a text label.
- **Sources** for the market facts are linked in section 2. Everything else is either computed from the provided dataset or labelled as simulated or assumption.

---

## 11. Known limitations

- **Cash is simulated.** The collections ledger is a deterministic model of payment behaviour, not bank data. Real receipts can be recorded in Execute → Collections, and every metric then uses them.
- **Persistence is per browser** (localStorage, plus JSON export/import). A shared multi-user deployment would need a backend such as Supabase or Postgres. The mutation layer is the single seam where that would plug in.
- **Spend is pro-rata.** Spend accrues linearly over each campaign's planned window, not from invoices.
- **The model is simple and deterministic.** It has no confidence intervals, and stage probabilities and timings are fixed assumptions, editable in code or via saved strategy parameters.
- **The offline analyst is rule-based.** It covers the common question families and many phrasings, but unusual wording may get a "not sure what to look at" reply. Claude mode handles open-ended language.
- **No live Claude test.** The live Claude path was not exercised end to end (see Testing).
- **Not loaded here:** the attendee dataset. Activation links are shown only as associations.
- **The planning frame mixes two uses.** The dataset is both the evidence for the next plan and the replayable live data (see 3.4). Targets therefore describe what the plan aims for, and the dashboard shows how far the 2025 machine falls short of them.
