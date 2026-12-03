# PharmaTrace

Blockchain cold-chain provenance tracking for medicines. CSE 540, Group 15, Fall B 2026.

**Status: final submission.** All five contract modules (AccessRoles, BatchRegistry, StatusModule,
CustodyModule, OracleModule), the Node.js temperature simulator and the React web app are
implemented, tested and deployed.

- **Live web app:** <https://ancypatel-21.github.io/PharmaTrace/>, connected to the Amoy
  deployment below. The public verify page needs no wallet; role pages need MetaMask on Amoy.
- **Contract on Polygon Amoy:** [`0xDb8812DD7a2EdC27ca01aa912162621292A2bf04`](https://amoy.polygonscan.com/address/0xDb8812DD7a2EdC27ca01aa912162621292A2bf04#code)
  (replaces the earlier deployment `0x265D…53A4`),
  source verified on Polygonscan.
- **Run it locally:** one command, see [Quick start](#quick-start-one-command-local-demo) and
  [`docs/demo-runbook.md`](docs/demo-runbook.md).
- **Tests:** `npx hardhat test` (273 contract tests, including two end-to-end journeys),
  `npm run test:sim` (71 simulator tests) and `cd web && npx vitest run` (87 web tests).
- **Gas and cost analysis:** [`docs/gas-report.md`](docs/gas-report.md).

## Problem

Insulin, vaccines, and other temperature-sensitive medicines pass through manufacturers,
distributors, carriers, and pharmacies that each keep separate records. No party can prove a
batch is authentic or that it stayed within the required 2-8 °C range, so counterfeit or
heat-damaged products can reach patients unnoticed and recalls are slow. PharmaTrace records each
batch's registration, custody transfers, storage conditions, and certificate hashes on a
tamper-evident ledger, so every participant and the public can verify a batch's history.

## System overview

One Solidity contract, `ProvenanceTracker`, on the Polygon Amoy testnet (Hardhat + OpenZeppelin),
with role-based access for Manufacturer, Distributor, Carrier, Pharmacy, Regulator and Oracle. It
registers batches with unique IDs, runs two-step custody transfers (send, then accept), enforces a
status state machine (Created, InTransit, Received, Stored, Dispensed, plus Quarantined and
Recalled), and emits an event for every change. Off-chain, a Node.js IoT simulator reports
temperature summaries through the Oracle role; any reading outside 2-8 °C quarantines the batch
automatically. A React web app serves each role plus a public verify page for consumers.

The contract is composed from small per-owner module files rather than one shared file, so five
people never edit the same code at once. See [`docs/architecture.md`](docs/architecture.md) for
the module layout and [`docs/access-matrix.md`](docs/access-matrix.md) for the per-stakeholder
access table required by the course spec.

## Team

| Member | Feature area |
| --- | --- |
| Ancy Pankajkumar Patel | Roles, registration, access control, deployment configuration |
| Shreyanshi Dipinkumar Bhatt | Status transitions, quarantine/recall logic, regulator workflow |
| Nandana Vikraman | Custody transfers, provenance/history tracking, related UI |
| Barath Suresh | Temperature simulator, oracle integration, excursion detection |
| Vigneshkumar Venugopal | Public verification/history UI, system integration, end-to-end testing |

## Status state machine

| From | To | Trigger / actor |
| --- | --- | --- |
| `Created` | `InTransit` | Current custodian initiates a transfer (only after Regulator approval) |
| `InTransit` | `Received` | Pending custodian accepts the transfer |
| `Received` | `Stored` | Current custodian marks the batch stored |
| `Received` / `Stored` | `InTransit` | Current custodian initiates the next transfer |
| `Stored` | `Dispensed` | Pharmacy custodian dispenses (terminal) |
| any non-terminal | `Quarantined` | Regulator, or automatically on a temperature excursion |
| `Quarantined` | previous status | Regulator releases the quarantine |
| `Quarantined` | `Recalled` | Regulator, or the batch's own Manufacturer, recalls the batch (terminal) |

Full detail, including quarantine and terminal-state behavior: [`docs/state-machine.md`](docs/state-machine.md).

## Contract interface by feature

All signatures below are declared in [`contracts/interfaces/IProvenanceTracker.sol`](contracts/interfaces/IProvenanceTracker.sol),
with full NatSpec on each function. Shared types live in [`contracts/PharmaTypes.sol`](contracts/PharmaTypes.sol):
the `Status` enum, the `Batch` struct, and the `TempSummary` struct (temperatures as tenths of a
degree Celsius, e.g. 80 = 8.0 °C).

### Roles, registration, access control and deployment (Ancy)

Implemented in [`contracts/modules/AccessRoles.sol`](contracts/modules/AccessRoles.sol) and
[`contracts/modules/BatchRegistry.sol`](contracts/modules/BatchRegistry.sol), tested in
[`test/roles.test.js`](test/roles.test.js) and [`test/registration.test.js`](test/registration.test.js),
with the admin and manufacturer pages at `/admin` and `/manufacturer` in the web app.

**Access control**

Six participant roles (`MANUFACTURER_ROLE`, `DISTRIBUTOR_ROLE`, `CARRIER_ROLE`, `PHARMACY_ROLE`,
`REGULATOR_ROLE`, `ORACLE_ROLE`) built on OpenZeppelin's `AccessControl`, plus `DEFAULT_ADMIN_ROLE`
for the deploying account. Every other module gates its functions with `onlyRole(...)` against
these same constants, so access control lives in exactly one place.

- `registerParticipant(account, role, name)` — admin-only; rejects the zero address, a role that
  isn't one of the six (so `DEFAULT_ADMIN_ROLE` itself can never be handed out through this
  function), and a duplicate grant. Stores a display name so the UI can show "CityCare Pharmacy"
  instead of an address. Emits `ParticipantRegistered`.
- `revokeParticipant(account)` — admin-only; revokes every participant role the account holds (the
  interface takes no role argument) and clears its name. Reverts if the account holds none.
- `participantName(account)` — read; not part of the frozen interface, added as a small
  convenience so the UI never has to re-scan events just to show a name.

**Batch registration**

- `registerBatch(productName, lotNumber, expiryDate, certificateHash)` — Manufacturer-only;
  returns an auto-incrementing `batchId` starting at 1. Rejects empty fields, an expiry date that
  isn't strictly in the future, and a lot number already used by the same manufacturer (lot
  numbers are unique per manufacturer, not globally — two different manufacturers may reuse the
  same lot number). The new batch starts as `Status.Created`, with the manufacturer as its
  current custodian and nothing pending. Emits `BatchRegistered`.
- `getBatch(batchId)`, `batchExists(batchId)`, `totalBatches()` — reads; `getBatch` reverts with
  `UnknownBatch` for an unregistered ID.

Invalid actions revert with custom errors (`InvalidParticipantRole`, `AlreadyRegistered`,
`NotRegistered`, `ZeroAddress`, `EmptyField`, `ExpiryInPast`, `DuplicateLot`, `UnknownBatch`)
instead of revert strings, which is both clearer for the caller and cheaper in gas.

**Admin and Manufacturer pages** ([`web/src/pages/Admin.jsx`](web/src/pages/Admin.jsx),
[`web/src/pages/Manufacturer.jsx`](web/src/pages/Manufacturer.jsx)): the Admin page registers and
revokes participants and lists everyone currently registered, read from `ParticipantRegistered`
events and cross-checked live against `hasRole`. The Manufacturer page registers a batch, shows
its ID and QR code once the transaction is mined, and lists the batches that account has already
registered.

**Deployment**

`scripts/deploy.js` deploys the contract and writes `deployments/<network>.json` (address, chain
ID, deployer, block, transaction hash). `scripts/seed-roles.js` grants the six roles to demo
accounts — the next six default signers on `localhost`/`hardhat` automatically, or public
addresses from `deployments/demo-accounts.json` on any other network (see
[`deployments/README.md`](deployments/README.md)). `scripts/export-abi.js` copies the deployed
address and ABI into `web/src/contracts/` and `simulator/config/`, in the format
[`web/src/lib/config.js`](web/src/lib/config.js) expects.

**Live on Polygon Amoy:** deployed and verified at
[`0xDb8812DD7a2EdC27ca01aa912162621292A2bf04`](https://amoy.polygonscan.com/address/0xDb8812DD7a2EdC27ca01aa912162621292A2bf04#code)
(chain ID 80002). This replaces the earlier deployment `0x265D2838168F3E6B147E25a424411C7106e853A4`.
Source is verified on Polygonscan, so anyone can read every function and the exact deployed
bytecode without trusting this README.

**Gas and scalability:** [`docs/gas-report.md`](docs/gas-report.md) — per-function gas from the
full test suite, the actual cost of this Amoy deployment, a cost comparison against Polygon PoS
mainnet and Ethereum mainnet, and the storage-vs-events design trade-off behind these numbers.

**Tests**

```bash
npx hardhat test test/roles.test.js test/registration.test.js
cd web && npx vitest run src/lib/admin.test.js
```

### Status transitions, quarantine/recall and regulator workflow (Shreyanshi)

Implemented in [`contracts/modules/StatusModule.sol`](contracts/modules/StatusModule.sol) (S2-S4),
tested in S5, with the Regulator dashboard in S6.

**Public functions**

- `markStored(batchId)` — current custodian moves a `Received` batch to `Stored`.
- `markDispensed(batchId)` — Pharmacy custodian moves a `Stored` batch to `Dispensed` (terminal).
- `quarantineBatch(batchId, reason)` — Regulator-only, from any non-terminal status; the status held before quarantine is recorded. Emits `BatchQuarantined`.
- `releaseQuarantine(batchId)` — Regulator-only; restores exactly the recorded previous status. A pending transfer is kept, so a batch quarantined in transit can still be accepted or cancelled afterwards. Emits `QuarantineReleased`.
- `recallBatch(batchId, reason)` — Regulator, or the Manufacturer that registered the batch (while it still holds the Manufacturer role). Works from any non-terminal status by moving through `Quarantined` in the same transaction; clears any pending transfer. `Recalled` is terminal. Emits `BatchRecalled`.
- `approveBatch(batchId, certificateHash)` — Regulator-only, one-time; sets `approved`, records the approving Regulator and anchors the certificate hash. Emits `BatchApproved`.

**Shared internal hooks used by the other modules**

- `_changeStatus(batchId, newStatus)` — the single gate for every status change in the system. It checks the transition table above and emits `StatusChanged(batchId, from, to, actor)`. CustodyModule calls it on send, accept and cancel; OracleModule reaches it through `_quarantine`.
- `_quarantine(batchId, reason)` — called by OracleModule when a temperature report is outside 2-8 °C.
- `notFrozen(batchId)` modifier — rejects batches that are `Quarantined`, `Recalled` or `Dispensed`.

**Team decisions implemented**

- A batch must be approved by a Regulator before its first shipment: `Created` → `InTransit` reverts with `NotApproved` until `approveBatch` is called.
- A Manufacturer may recall its own batches; only a Regulator can quarantine or release.
- A pending transfer can be cancelled, returning the batch only to the status it held before the transfer.

Invalid actions revert with custom errors (`InvalidTransition`, `NotApproved`, `BatchFrozen`,
`NotQuarantined`, `EmptyReason`, `RecallNotAuthorized`, `AlreadyApproved`, `EmptyCertificateHash`).

**Regulator dashboard** (`/regulator` in the web app, [`web/src/pages/Regulator.jsx`](web/src/pages/Regulator.jsx)):
connect a wallet with the Regulator role (on a local node, Hardhat account #5 after
`scripts/seed-roles.js`). It lists every batch with a status filter, highlights quarantined
batches and temperature excursions, and offers approve (paste a certificate hash or hash a file in
the browser), quarantine and recall with a reason, and release. Only actions the contract would
accept are shown.

**Tests**

- [`test/status.test.js`](test/status.test.js) — every from/to pair of the transition table (84 pairs), the approval gate, recorded previous statuses, `notFrozen`, `markStored` and `markDispensed`.
- [`test/regulator.test.js`](test/regulator.test.js) — quarantine, release, recall and approval on the real contract, manufacturer recall, and role checks for every regulator action.
- [`web/src/lib/regulator.test.js`](web/src/lib/regulator.test.js) — dashboard logic: filters, sorting, available actions per status, input checks and error messages.

```bash
npx hardhat test test/status.test.js test/regulator.test.js
cd web && npx vitest run src/lib/regulator.test.js
```

### Custody transfers and provenance history (Nandana)

Implemented in [`contracts/modules/CustodyModule.sol`](contracts/modules/CustodyModule.sol) (N2-N3),
tested in [`test/custody.test.js`](test/custody.test.js) (N4), with the Custody page and the
custody timeline in the web app (N5-N6).

Every handoff takes two signatures: the current custodian sends the batch, and the named recipient
must accept it. Custody changes only when both have signed, so no one can push a batch onto a
participant who never received it.

**Public functions**

- `initiateTransfer(batchId, to)` — current custodian only. `to` must hold a role the sender's role may hand off to (hop table below), and no other transfer may be pending. Sets `pendingCustodian` and moves the batch to `InTransit`. Emits `CustodyTransferInitiated`.
- `acceptTransfer(batchId)` — the pending custodian only. The hop is checked again, so if either side's role was revoked in between, custody does not move. Moves custody to the caller, moves the batch to `Received` and appends a `CustodyRecord`. Emits `CustodyTransferAccepted`.
- `cancelTransfer(batchId)` — the sender (still the current custodian) withdraws a transfer that has not been accepted. The batch returns to exactly the status it held before the transfer (`Created`, `Received` or `Stored`). Emits `CustodyTransferCancelled`.
- `getCustodyHistory(batchId)` — every accepted handoff, oldest first, as `CustodyRecord {from, to, timestamp, statusAfter}`. The first holder is `batch.manufacturer`.
- `getHistoryLength(batchId)` — the number of accepted handoffs.

Both reads return an empty list or 0 for an unknown ID instead of reverting, so the public verify
page never has to catch an error.

**Allowed hops**

| Sender role | May hand off to |
| --- | --- |
| Manufacturer | Distributor, Carrier |
| Distributor | Carrier, Pharmacy |
| Carrier | Distributor, Pharmacy |
| Pharmacy | none: the final holder marks the batch stored, then dispensed |

An account holding several roles may make any hop one of its roles allows.

**How custody works with the other modules**

- Custody never sets a status itself. Send, accept and cancel all go through Shreyanshi's `_changeStatus`, so the transition table in StatusModule is the single source of truth.
- A batch must be approved by a Regulator before its first shipment: `initiateTransfer` on an unapproved `Created` batch reverts with `NotApproved`.
- A `Quarantined`, `Recalled` or `Dispensed` batch cannot be sent, accepted or cancelled.
- A batch quarantined in transit keeps its pending transfer: after the Regulator releases it, the recipient can still accept it or the sender can cancel. A recall clears the pending transfer.

**Storage vs. events**

Only one small record per accepted handoff is stored. Everything else, such as when a handoff
started, cancelled handoffs and every status change, lives in the `CustodyTransferInitiated`,
`CustodyTransferCancelled` and `StatusChanged` events, which cost far less gas than storage.
Average gas from [`docs/gas-report.md`](docs/gas-report.md): `initiateTransfer` 47,919,
`acceptTransfer` 109,244 and `cancelTransfer` 38,984. Most of the gap between accepting and
sending is the new history record: two fresh storage slots, since `from` fills one, and `to`,
`timestamp` and `statusAfter` pack into the second.

Invalid actions revert with custom errors (`NotCurrentCustodian`, `InvalidNextHop`,
`TransferAlreadyPending`, `NoPendingTransfer`, `NotPendingCustodian`), plus `UnknownBatch`,
`NotApproved` and `InvalidTransition` from the other modules.

**Custody page and timeline**

- **Custody page** (`/custody`, [`web/src/pages/Custody.jsx`](web/src/pages/Custody.jsx)): for a Manufacturer, Distributor, Carrier or Pharmacy wallet (on a local node, Hardhat accounts #1-#4 after `scripts/seed-roles.js`).
  - **Incoming transfers:** batches waiting for this wallet, with an Accept button.
  - **Batches you hold:** a "Send to" list showing only the participants the contract will accept as the next hop, plus "Other address". Also Cancel transfer, and Mark stored / Mark dispensed (StatusModule).
  - **Approval:** an unapproved batch shows "Waiting for Regulator approval" instead of a Send form.
  - **Errors:** reverts are shown as plain sentences.
- **Custody timeline** ([`web/src/components/CustodyTimeline.jsx`](web/src/components/CustodyTimeline.jsx)): registration, then every accepted handoff with participant names, times and status, then any pending handoff. It is read-only, so the public verify page embeds it too.
- **Shared logic** ([`web/src/lib/custody.js`](web/src/lib/custody.js)): the hop table, the participant list (from `ParticipantRegistered` events, re-checked with `hasRole` so revoked roles drop out) and the error messages. If participant names can't be loaded, the page keeps working with plain addresses.

**Tests**

- [`test/custody.test.js`](test/custody.test.js) — 47 tests:
  - every sender role against every other role
  - wrong callers, double accept, and a sender or recipient revoked mid-transfer
  - the approval gate
  - cancel back to `Created`, `Received` or `Stored`
  - quarantined, recalled and dispensed batches
  - history order and content, and one full Manufacturer → Pharmacy → Dispensed journey
- [`web/src/lib/custody.test.js`](web/src/lib/custody.test.js) — 14 tests: the hop table, recipient filtering, the approval check, the participant list and its fallback, splitting incoming from held batches, timeline entries and error messages.

The contract tests deploy [`contracts/test/CustodyTestHarness.sol`](contracts/test/CustodyTestHarness.sol):
the full `ProvenanceTracker` plus three test-only helpers that quarantine, release or recall a batch
through the real `_changeStatus`. They let the tests set up frozen batches directly.

```bash
npx hardhat test test/custody.test.js
cd web && npx vitest run src/lib/custody.test.js
```

### Temperature simulator and oracle integration (Barath)

A Node.js simulator plays the temperature sensors, summarises each window of readings and reports
the summary on-chain as the Oracle role. The contract checks the 2-8 °C range itself, so an
out-of-range report quarantines the batch in the same transaction. Raw readings never go on-chain:
only a summary and a hash do.

```
simulator/src/generate.js  ->  summarize.js  ->  oracle-client.js  ->  OracleModule.reportTemperature
   readings (scenario)         min/max/count       signs and sends        stores summary, checks range,
                               + keccak256 hash    (retries network       quarantines on an excursion
                                                    failures)
```

**On-chain** ([`contracts/modules/OracleModule.sol`](contracts/modules/OracleModule.sol))

- `reportTemperature(batchId, minTenthsC, maxTenthsC, readingCount, windowStart, windowEnd, readingsHash)` — Oracle-only. Temperatures are `int16` tenths of a degree (2.0 °C = 20), so no decimals are needed; the range 20-80 is inclusive.
- Accepted only while the batch is `InTransit`, `Received` or `Stored`. It stores the latest `TempSummary` and a report count, and emits `TemperatureReported`.
- If `min < 20` or `max > 80` it also emits `TemperatureExcursion` and calls `_quarantine`, so the batch is `Quarantined` when the transaction ends (`BatchQuarantined` and `StatusChanged` come from the hook). An in-range report leaves the status unchanged.
- `getLatestTemperature(batchId)` — latest summary and report count. Only the latest summary is stored; earlier reports live in the events, which cost less gas.
- Reverts: `BatchNotReportable`, `InvalidTemperatureRange` (min above max), `InvalidReadingWindow` (zero readings or window ending before it starts), `UnknownBatch`, and `AccessControlUnauthorizedAccount` for any caller without the Oracle role.
- Gas: about 123k for an in-range report and 156k for one that quarantines ([`docs/gas-report.md`](docs/gas-report.md)).

**Simulator** ([`simulator/`](simulator/))

| File | What it does |
| --- | --- |
| [`src/generate.js`](simulator/src/generate.js) | Readings for one batch at a fixed interval (default 12 readings, 300 s apart). The random generator is seeded (default: the batch ID), so a run is reproducible. |
| [`src/summarize.js`](simulator/src/summarize.js) | Reduces a window to min, max, average, count and window times, and hashes the raw readings JSON with keccak256. |
| [`src/oracle-client.js`](simulator/src/oracle-client.js) | ethers v6 client: checks the chain and the Oracle role, submits the report, and retries network failures. A contract revert is not retried; it is decoded and shown. |
| [`index.js`](simulator/index.js) | The command line (`npm run sim`). |
| `config/<network>.json` | Contract address and ABI, written by `scripts/export-abi.js`. |
| `data/` | The raw readings JSON that each hash covers (git-ignored). |

Scenarios (`--scenario`):

| Scenario | Readings | Result on-chain |
| --- | --- | --- |
| `normal` | about 5.0 °C with small noise | stored, status unchanged |
| `excursion` | normal, then the last quarter of the window at 8.5-10.0 °C | batch is quarantined |
| `noisy` | large swings clamped to 2.2-7.8 °C | stored, no quarantine (noise alone must not quarantine) |

**Run it** on a local node. A batch must already be approved and in a reportable status; the demo
helper creates one:

```bash
npx hardhat run scripts/demo-batch.js --network localhost     # prints the batch ID
npm run sim -- --network localhost --batch 1 --scenario excursion
```

```
PharmaTrace oracle simulator: excursion scenario, batch 1, localhost
  min/max/avg 4.4 C / 9.1 C / 5.9 C
  excursion  yes
  hash       0x…
  status     InTransit (before)
  status     Quarantined (after), report #1
EXCURSION: the contract quarantined the batch.
```

| Option | Meaning | Default |
| --- | --- | --- |
| `--network` | `localhost` or `amoy` | `localhost` |
| `--batch` | batch ID to report on | `1` |
| `--scenario` | `normal`, `excursion` or `noisy` | `normal` |
| `--count`, `--interval` | readings per window, seconds between them | `12`, `300` |
| `--seed` | random seed | the batch ID |
| `--retries` | retries for network failures | `3` |
| `--dry-run` | print the summary and hash, send nothing | off |
| `--no-write` | do not save the raw readings to `simulator/data/` | off |

Use `--dry-run` to see a scenario's numbers without a node or a key. On a local node the client
signs with Hardhat account #6, which `scripts/seed-roles.js` registers as the Oracle.

**On Polygon Amoy**, set `ORACLE_PRIVATE_KEY` and `AMOY_RPC_URL` in `.env` (never commit it; any Amoy
endpoint works, and `RPC_URL`, if set, takes precedence). The wallet needs test POL and must hold the
Oracle role: the client checks this first and stops with a clear message if it does not.

```bash
npm run sim -- --network amoy --batch 1 --scenario excursion
```

**Checking the raw data.** Each run saves the exact readings JSON in `simulator/data/`; the hash sent
on-chain is the keccak256 of that file's bytes, so anyone with the file can recompute it and compare it
with the report.

**Tests**

- [`test/oracle.test.js`](test/oracle.test.js) — 43 contract tests: role checks, in-range and excursion reports, the 20 and 80 boundaries, and batches that cannot be reported on.
- [`simulator/test/`](simulator/test/) — 71 tests: generator, summary and hash, the client's retry and error handling, and an integration test that starts a real Hardhat node and runs the client against it.

```bash
npx hardhat test test/oracle.test.js
npm run test:sim
```

**Trust assumption (the oracle problem).** A contract cannot check the physical world, so it trusts
reports signed by the Oracle wallet. The hash proves the saved readings were not changed afterwards,
not that the sensor told the truth. A compromised key or sensor could quarantine good batches or hide
a bad reading. Future work: several independent oracles that must agree, and readings signed by the
sensor itself.

### Public verification UI and system integration (Vigneshkumar)

Owns the React web app every role page runs on (V2), the public verify page (V3), batch QR codes
(V4), the end-to-end tests (V5) and the one-command local demo (V6).

**Public verification reads** (declared in V1, implemented in [`contracts/ProvenanceTracker.sol`](contracts/ProvenanceTracker.sol) and OracleModule)

- `getBatchSummary(batchId)` — everything the verify page needs in one call: `exists`, the `Batch`, the latest `TempSummary`, the temperature report count and the approving Regulator. Returns `exists = false` for unknown IDs instead of reverting, so the page can show "Not found" without catching an error.
- `getLatestTemperature(batchId)` — latest temperature window and report count.
- Field-by-field mapping from contract to screen, and the events the UI queries: [`docs/ui-data.md`](docs/ui-data.md).

**Web app** ([`web/`](web/), Vite + React 19 + ethers v6; layout in [`web/README.md`](web/README.md))

- Two connections: a read-only `JsonRpcProvider` (public pages and role detection, no wallet needed) and MetaMask for transactions.
- Contract config loaded from the `web/src/contracts/<network>.json` file written by `scripts/export-abi.js`, chosen by `VITE_NETWORK` (`localhost` or `amoy`).
- Role detection with `hasRole` for the six roles plus Admin; `<RequireRole>` shows a clear message when the connected wallet lacks the role a page needs.
- Routes: `/admin`, `/manufacturer`, `/custody`, `/regulator`, `/verify/:id`, with shared layout, status and role badges.

**Public verify page** (`/verify/:id`, [`web/src/pages/Verify.jsx`](web/src/pages/Verify.jsx))

- No wallet, works on a phone. Shows product, lot, expiry, manufacturer and current holder (with participant names), the Regulator approval badge with the certificate hash, the latest temperature window with an in/out-of-range badge and any excursions, the custody timeline (Nandana's `<CustodyTimeline>`), and approvals, storage, quarantine and recall events.
- A red banner with the reason for **Quarantined** and **Recalled** batches; warnings for expired and unapproved batches; "Not found" for unknown IDs.
- Reads `getBatchSummary` plus the batch's events in one `eth_getLogs` call ([`web/src/lib/verify.js`](web/src/lib/verify.js)). If the log query fails, the page still shows everything from `getBatchSummary`.

**Batch QR codes** ([`web/src/components/BatchQR.jsx`](web/src/components/BatchQR.jsx))

- After registering a batch, the Manufacturer page shows a QR code linking to `/verify/<id>`, with copy-link and a print-ready SVG download. Every batch in the Manufacturer's list has one too.
- Links use `VITE_PUBLIC_URL` if set, otherwise the address the app was opened from. On a local node the verify page reads from the machine that served it, so a phone that scans a QR on the same Wi-Fi reads from the laptop's node (`npm run demo -- --lan`).

**End-to-end journeys** ([`scripts/e2e-journey.js`](scripts/e2e-journey.js), [`test/e2e.test.js`](test/e2e.test.js))

- Happy path: register → approve → Manufacturer→Distributor send + accept → store → normal temperature report → Distributor→Pharmacy send + accept → store → dispense.
- Excursion path: register → approve → ship to a Carrier → excursion report → automatic quarantine → Regulator recall.
- Temperature windows come from the simulator's own code, so contract, roles and simulator are tested together. The test also runs the verify page's data layer to confirm it shows the Recalled banner, reason, excursion and quarantine.
- Run against a local node, the script seeds demo data and prints the gas used per step.

**One-command local demo** ([`scripts/demo.js`](scripts/demo.js), [`docs/demo-runbook.md`](docs/demo-runbook.md))

- `npm run demo` starts a node, deploys, registers the six participants, exports the ABI, seeds batch #1 (Dispensed) and #2 (Recalled) and starts the web app. Ctrl+C stops everything. `--lan` makes it reachable from a phone.
- The runbook covers MetaMask setup, a demo walkthrough by role, individual commands and troubleshooting.

**Tests**

- [`test/e2e.test.js`](test/e2e.test.js) — both journeys on the real contract (10 tests).
- [`web/src/lib/verify.test.js`](web/src/lib/verify.test.js) — batch ID parsing, event-to-activity mapping, warnings and temperature state (14 tests).
- [`web/src/lib/qr.test.js`](web/src/lib/qr.test.js) — QR deep links, localhost detection, phone RPC host (6 tests).
- [`web/src/lib/lib.test.js`](web/src/lib/lib.test.js) — contract config loading, role ids and detection, formatting (9 tests).

```bash
npm run test:e2e        # end-to-end journeys
npm run test:web        # all web app unit tests
npm run test:all        # contracts + simulator + web
```

## Dependencies

- [Node.js](https://nodejs.org/) 18+ and npm
- [Hardhat](https://hardhat.org/) 2.29 (`hardhat`) with the [Hardhat Toolbox](https://hardhat.org/hardhat-runner/plugins/nomicfoundation-hardhat-toolbox) 5.0 (bundles `ethers` v6, `hardhat-gas-reporter`, `hardhat-verify`, Chai matchers, and network helpers)
- [OpenZeppelin Contracts](https://docs.openzeppelin.com/contracts/5.x/) 5.6 (`@openzeppelin/contracts`) — `AccessControl` for role-based access
- [solhint](https://protofire.github.io/solhint/) 6.2 and [prettier](https://prettier.io/) 3.9 with `prettier-plugin-solidity`, for linting and formatting
- `dotenv`, to load `.env` into `hardhat.config.js`

All of the above are pinned in [`package.json`](package.json); `npm install` installs the exact
versions from [`package-lock.json`](package-lock.json). The web app (`web/`) and the simulator
(`simulator/`) have their own `package.json` files with their own dependencies.

## How to run

### Quick start: one-command local demo

```bash
npm run setup   # install root and web/ dependencies (first time only)
npm run demo    # local node + deploy + roles + demo batches + web app at http://localhost:5173
```

See [`docs/demo-runbook.md`](docs/demo-runbook.md) for MetaMask setup, the demo walkthrough,
phone/QR scanning (`npm run demo -- --lan`) and troubleshooting.

### Step by step

```bash
# install dependencies
npm install

# copy env template and fill in real values (never commit .env)
cp .env.example .env

# compile contracts
npm run compile

# run the contract test suite
npm test

# lint / format Solidity
npm run lint
npm run format
```

### Deploy locally and connect the web app / simulator to it

```bash
# start a persistent local node (separate terminal, leave running)
npx hardhat node

# deploy ProvenanceTracker to it, recording deployments/localhost.json
npx hardhat run scripts/deploy.js --network localhost

# grant the six participant roles to demo accounts (see deployments/README.md)
npx hardhat run scripts/seed-roles.js --network localhost

# export the address + ABI to web/src/contracts/ and simulator/config/
npx hardhat run scripts/export-abi.js --network localhost
```

Re-run `export-abi.js` for the current network any time a contract function or event signature
changes. The same three scripts work against `amoy` once `AMOY_RPC_URL` and
`DEPLOYER_PRIVATE_KEY` are set in `.env` (fund that wallet from the [Amoy
faucet](https://faucet.polygon.technology/) first) and `deployments/demo-accounts.json` has real
participant addresses filled in:

```bash
npx hardhat run scripts/deploy.js --network amoy
npx hardhat run scripts/seed-roles.js --network amoy
npx hardhat run scripts/export-abi.js --network amoy
npx hardhat verify --network amoy <deployed address>
```

The contract is already live on Amoy at
[`0xDb8812DD7a2EdC27ca01aa912162621292A2bf04`](https://amoy.polygonscan.com/address/0xDb8812DD7a2EdC27ca01aa912162621292A2bf04#code)
(see `deployments/amoy.json`); re-deploying creates a second, separate instance.

The web app and the simulator then read the exported files: `npm run web` (or `cd web && npm run
dev`) and `npm run sim -- --batch <id> --scenario normal`. `npm run demo` does all of the above in
one command; see [`docs/demo-runbook.md`](docs/demo-runbook.md).
