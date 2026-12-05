# Lane B4: real-swap fallback through UniversalRouter

Folder: `contracts/`. Read specs/lane-common.md, specs/interfaces.md, the committed contracts and tests, and `agent/data/spike-report.md` (the "flagged pools" section).

Finding from the Base pre-screen: 9 of the 40 most-routed hooked pools (all ELEVATE pairs, hooks sharing one bytecode, e.g. hook `0x3333Bb45…8Fc0` per the report) accept swaps only when the PoolManager sender is UniversalRouter; a fresh address, the 0x Settlers and V4Quoter all revert in `beforeSwap`. Today `ProbeVerifier.probe` does its real swap from a fresh `ProbeProxy`, so on such pools the whole probe reverts and nothing is recorded.

Change:
1. If the real swap from the fresh proxy reverts, run the real swap through **UniversalRouter** instead (the same `V4_SWAP` `SWAP_EXACT_IN_SINGLE` / `SETTLE_ALL` / `TAKE_ALL` plan `RouterProbe` already uses, but committed, delivering the output to `msg.sender`). For verdict purposes `actualOut` is the router-path output measured at the pool level as closely as the router allows (the amount the router took from PoolManager for the recipient); keep the delivered balance change in `deliveredOut`. Record `realPath(probeId)` (`FRESH` or `ROUTER`) in a new mapping. If both revert, the probe reverts with a clear error.
2. Keep the Verdict struct layout unchanged. Keep slashing rules from lane B3 unchanged (refusals never slash).
3. `CheckedSwap` should also work on router-only pools: if its direct swap reverts in the hook, retry through UniversalRouter and apply the same `maxTakeBps` and `minOut` checks on the delivered output.

Tests on the Base fork:
- A mock hook that refuses every PoolManager sender except UniversalRouter: the probe completes via the router path, `realPath == ROUTER`, `SENDER_DISCRIMINATION` set, fresh path failure recorded, no slash; CheckedSwap succeeds via the router.
- One **real** ELEVATE pool from `agent/data/hooked-pools.json` (pick one of the 9 flagged in `agent/data/spike-report.md`, pin the fork block at or after 66475414): the probe completes via the router path and the verdict fields are internally consistent; log coreOut vs actualOut and takeBps.
- All existing suites keep passing.

Re-run the deploy script dry run on a local anvil fork.
