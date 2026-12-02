# AgentPlus — system audit and improvements

Date: 2026-12-02
Repository: `skiblackk/AgentPlus-Management-Syste` · branch `main` · base commit `800736a`
Product: internal business workspace for an AI/software services company in Nairobi (clients, projects, finance, documents, services, team, HR, research, messages, monitor, assistant).

Stack kept as-is: React + Vite client, Express + tRPC API, Drizzle ORM on MySQL, existing session auth and role model. No framework rewrite, no schema change, no production resource touched.

---

## 1. Method

1. Read `README.md`, package scripts, `vercel.json`, the router, schema (18 migrations), access model and every business procedure; mapped each page in `client/src/App.tsx` to its tRPC procedure and table.
2. Traced each suspicious flow from UI event → procedure → SQL → response, so every item below is a confirmed defect, not a guess.
3. Ran the project's checks, then exercised the changed server flows end-to-end against a local MySQL instance with a temporary invoice, payments and PDF download. All temporary rows were deleted afterwards; the local database is back to `INV-2026-003` and `INV-2026-006`.

`pnpm` is declared in `package.json` but is not installed on this machine, so `pnpm check` / `pnpm test` / `pnpm build` could not be invoked as written. The exact same scripts were run through their binaries instead (see §5).

---

## 2. Baseline before changes

| Check | Command | Result |
| --- | --- | --- |
| Types | `node node_modules/typescript/bin/tsc --noEmit` | exit 0 |
| Tests | `node node_modules/vitest/vitest.mjs run` | 6 files, 31 tests passed |
| Build | `node node_modules/vite/bin/vite.js build` + esbuild | exit 0 |

So the codebase was green before the audit. Everything below is behaviour that compiled cleanly but was wrong at runtime.

---

## 3. Findings

Severity is about user/business impact, not code size. "Verified" means reproduced against the running app and re-checked after the fix.

### High

**H1 — Client invoices and payments were sent to members without finance access. Verified, fixed.**
`business.clients.get` returned the client's full `transactions` and `documents` arrays (and project budgets) and the client list returned per-client received/outstanding totals, for *any* role with CRM access. `project_manager` has CRM but not finance; `ClientDetail.tsx` hid the sections behind `canSeeFinance`, so the browser simply did not render data it had already received. UI hiding is not authorization.
Reproduce (before): sign in as a `project_manager`, open `/clients/6`, inspect the tRPC response — it contained invoices, payments and `totals`.
Fix: the procedure now withholds finance rows and zeroes money fields unless the caller holds the `finance` module; project budgets are only returned to finance roles. The CSV export in `Clients.tsx` also drops its money columns for those members.

**H2 — Payments could exceed the invoice balance, inflating revenue. Verified, fixed.**
`documents.recordPayment` accepted any positive amount. Paying USD 130.00 against a USD 125.00 invoice was stored, counted in `financials()` revenue, and the invoice flipped to paid.
Reproduce (before): `recordPayment` with `amountMinor` greater than `totalMinor − paid`.
Fix: the balance is computed before writing and an overpayment is refused with the exact outstanding amount; a fully paid invoice refuses further payments. Message example: *“That is more than the outstanding balance of USD 125.00 on INV-2026-012.”*

**H3 — Invoice creation could leave a half-written document. Verified by the flow, fixed.**
`documents.create` inserted the document with a `TMP-…` number, then updated the number, then inserted line items — three separate statements with no transaction. A failure after the first left a numbered-as-temporary invoice with no lines, which then appeared in the documents list and could be sent.
Fix: insert, numbering and items run inside one `db.transaction`; the number is returned only after all three commit.

**H4 — “Today” was computed in Asia/Singapore for a Nairobi business. Verified, fixed.**
`server/business.ts`, `server/hrReports.ts`, `server/assistant.ts` and `client/src/business/format.ts` derived the current date with `timeZone: "Asia/Singapore"` (UTC+8), while attendance (`server/people.ts`) already used `Africa/Nairobi` (UTC+3). From 19:00 Nairobi onwards the app believed it was already tomorrow.
Impact: default invoice issue date and due date, overdue flags on invoices/projects/tasks, dashboard month-to-date and recurring revenue, report ranges, assistant “today”, and the new-invoice year used in document numbers.
Fix: one shared helper `server/businessDate.ts` (`businessToday()`), used by all server modules; the client uses `Africa/Nairobi` too. Dates now render in `en-GB` (`2 Dec 2026`), matching Kenyan business convention instead of Singapore's.

### Medium

**M1 — An administrator could demote a co-owner. Verified, fixed.**
`business.team.update` blocked demoting the *last* owner but allowed an `admin` to change any owner's role when a second owner existed.
Fix: only an owner may change another owner's role (`FORBIDDEN`). Last-owner protection is unchanged.

**M2 — An administrator could strip another administrator's module access. Fixed.**
The module toggle only protected owners, so two admins could lock each other out of the control room.
Fix: only an owner may narrow another `admin`'s modules.

**M3 — Google “Disconnect” forgot the tokens but did not revoke them. Fixed.**
`POST /api/integrations/google/disconnect` deleted the encrypted row; the grant stayed active in the Google account and the refresh token remained valid at Google.
Fix: the endpoint now calls `https://oauth2.googleapis.com/revoke` with the refresh token (falling back to the access token), reports `revoked`, and still deletes the row if Google is unreachable.
Not verifiable here: requires real Google OAuth credentials (none configured locally).

**M4 — Push unsubscribe was not scoped to the member. Fixed.**
`push.unsubscribe` deleted by endpoint URL alone, so any signed-in member who knew an endpoint could silence another person's phone. Now scoped by `userId`.
Not exercised end-to-end (no second device/subscription locally).

### Low / polish

**L1 — `services.list` returned a hard-coded `projectCount: 0`.** Replaced with a real count of projects per service, so the catalogue cannot report fake usage.

**L2 — Global search returned the service catalogue to members without catalog access.** The `services` branch of `business.search` is now gated on the `catalog` module, matching `/services` itself.

**L3 — Singapore branding in a Nairobi product.** New-client placeholders read “Acme Robotics Pte Ltd”, “+65 8123 4567”, “Singapore”; every new invoice defaulted to *“Bank transfer to AgentPlus Pte Ltd · UEN 202412345K”* — a fabricated Singapore company registration printed on customer invoices; the tax field was labelled “GST”.
Fixed: placeholder example is “Acme Traders Ltd”, “+254 712 345 678”, “Nairobi, Kenya”; default payment instruction is *“Pay by bank transfer or M-Pesa and quote the invoice number as the reference.”*; label is now “Tax / VAT %”. No stored data was rewritten.

### Confirmed but deliberately not changed

- **Mixed-currency aggregation.** `documents.currency` and `transactions.currency` exist and the PDF hard-codes `USD`, but every create path writes USD and the local database contains only USD, so no amount is currently misinterpreted. Changing aggregation semantics silently would violate “do not reinterpret stored amounts”; it needs an explicit product decision (see backlog).
- **`TODO.md` / `plan.md`** describe an earlier Manus “work log” product (boards, Manus OAuth, Singapore digests). They are stale and contradict the current app. Left in place rather than deleted without approval.
- **`BKM-SECURITY-REPORT.pdf`** and `server/bkmAlerts.ts` belong to another product line; untouched.

---

## 4. Files changed

| File | Change |
| --- | --- |
| `server/businessDate.ts` *(new)* | Single Nairobi business-date helper. |
| `server/invoiceStatus.ts` *(new)* | Pure invoice status rule (paid/partial/sent, void never revived). |
| `server/businessDate.test.ts` *(new)* | Regression tests for the date boundary and status rule. |
| `server/business.ts` | Nairobi `today()`; finance payload withheld in `clients.list`/`clients.get`; transactional `documents.create`; overpayment guard + transactional payment write; owner/admin protection in `team.update`/`team.access`; user-scoped `push.unsubscribe`; real `projectCount`; gated service search; `syncInvoiceStatus` uses the shared rule. |
| `server/hrReports.ts` | Nairobi `today()`. |
| `server/assistant.ts` | Nairobi `today()`. |
| `server/integrations.ts` | Revoke the Google grant on disconnect. |
| `client/src/business/format.ts` | Nairobi `todayIso()`, `en-GB` date rendering. |
| `client/src/business/pages/Clients.tsx` | Kenya-appropriate placeholders; CSV money columns only for finance roles. |
| `client/src/business/pages/Documents.tsx` | Truthful default payment instruction; “Tax / VAT %”. |
| `server/clientFinance.ts` *(new)* | Pure finance-visibility and client-redaction helpers used by `clients.get`. |
| `server/financeRules.ts` *(new)* | Pure invoice balance and overpayment rule used by `recordPayment`. |
| `server/teamRules.ts` *(new)* | Pure role-change and module-access rules used by `team.update` / `team.access`. |
| `server/clientFinance.test.ts`, `server/financeRules.test.ts`, `server/teamRules.test.ts` *(new)* | Regression tests for the three rules above. |
| `client/src/business/pages/Reports.tsx`, `Dashboard.tsx`, `ClientDetail.tsx` | Remaining Singapore (`en-SG`) timestamps rendered in `en-GB`. |

No migration, no new dependency, no environment variable, no schema change.

---

## 5. Verification actually run

| Check | Command | Result |
| --- | --- | --- |
| Types | `node node_modules/typescript/bin/tsc --noEmit` | **exit 0** |
| Tests | `node node_modules/vitest/vitest.mjs run` | **10 files, 56 tests passed** (31 existing + 25 new) |
| Client build | `node node_modules/vite/bin/vite.js build` | **exit 0** (existing >500 kB chunk warning) |
| Server bundle | `esbuild server/_core/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist` | **exit 0**, `dist/index.js` 375.0 kB |

End-to-end against local Express + MySQL (`NODE_ENV=development LOCAL_DEV_AUTH=1`, temporary invoice), 15/15 checks:

- invoice created as `INV-2026-012` with a final number (not `TMP-…`);
- total 125.00 from 2 × 50.00 + 1 × 25.00; both line items persisted;
- 130.00 payment rejected, message names the USD 125.00 balance;
- 50.00 payment → invoice `partial`, balance 75.00;
- 75.00 payment → invoice `paid`;
- further payment rejected;
- PDF download `%PDF-` … `%%EOF`, 185,115 bytes, filename `INV-2026-012.pdf`.

Permission boundaries (temporary role swap, restored afterwards):

- `project_manager`: `clients.get` → `canSeeFinance:false`, `transactions:[]`, `documents:[]`, project `budgetMinor:0`;
- `admin` demoting an owner → `403 Only an owner can change another owner's role`;
- `admin` narrowing an owner's modules → `400 Owners always keep full access`;
- demoting the last owner → `400 The workspace needs at least one owner`.

Automated regression coverage for the server rules (no database needed, so it runs in CI on every commit):

| Suite | Locks down |
| --- | --- |
| `server/clientFinance.test.ts` | Owner/admin/finance see client money, project_manager/staff do not; per-member grants and revocations are honoured; an owner cannot be narrowed; a redacted profile contains no invoices, payments, balances or project budgets. |
| `server/financeRules.test.ts` | A payment may equal the balance but not exceed it; a settled invoice refuses further payments; the message names the exact amount owed; an overpaid invoice never reports a negative balance. |
| `server/teamRules.test.ts` | Only an owner may grant owner access; an admin cannot demote an owner even when a second owner exists; the last owner cannot be demoted; titles and ordinary role changes pass; an owner's modules cannot be narrowed; an admin cannot cut off another admin; a member cannot remove their own team access. |

Cleanup verified: temporary invoice, items, payments, activity and notification rows deleted; documents are `INV-2026-003` and `INV-2026-006`, 2 transactions, 1 user.

### Not verified

- **No browser click-through.** The UI was not driven; the client build passing plus API checks is the extent of it. The changed copy and the CSV column logic were not seen rendered.
- **Google OAuth** connect/refresh/disconnect needs real credentials; none are present locally.
- **Second member / push** flows need a second account and a real device.
- **Partial-failure path** of the new invoice transaction was not simulated (no fault injection); correctness rests on the single `db.transaction` scope.
- **Production** was not touched, deployed to, or queried.

---

## 6. Deployment notes

- No migration and no new env vars. `GOOGLE_*` and `INTEGRATION_ENCRYPTION_KEY` remain required only for the Google connector.
- The date change is code-only; no stored date was rewritten. Existing documents keep their recorded `issueDate`.
- Deploy as a normal client + API build (`pnpm run build:vercel`). Rollback is a revert of the commit; no data cleanup is needed.

---

## 7. Unresolved risks and ranked backlog

1. **Financial reporting is single-currency in practice.** `documents`/`transactions` carry a currency, but every write path forces USD and totals sum `amountMinor` across rows regardless of currency. Decide: enforce USD, or introduce an explicit FX snapshot per transaction (never reinterpret history).
2. **The rules are unit-tested; the wiring is not.** `clientFinance`, `financeRules` and `teamRules` are covered by committed tests, but the tRPC procedures that call them still need a Vitest harness against a disposable MySQL schema to catch a procedure that stops calling them.
3. **Invoice status is only partly automatic.** `overdue` is never written by the server (it is derived in the UI from `dueDate`); a scheduled job should settle `sent → overdue` so exports and emails agree with the screen.
4. **Role-change audit is thin.** `team.update` records before/after, but there is no member-facing notice; a demotion takes effect silently on that member's next request.
5. **Large client bundle** (>500 kB) from the chart/UI dependencies; add route-level code splitting.
6. **Stale `TODO.md`/`plan.md`** and the BKM security report should be archived so the repository describes what it actually ships.
7. **Not covered by this pass:** project assignments for non-managers, notification fan-out volume, and the assistant's configured/unconfigured error surface.
