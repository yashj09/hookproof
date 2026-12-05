# Lane C2 (Day 1): fix the "Were you hooked?" measurement and drop the Alchemy dependency

Folder: `web/`. Read specs/lane-common.md, specs/interfaces.md and the current web code first (lane C built it; it is committed).

Two defects to fix. Keep everything else.

1. **The take compares the wrong numbers.** `lib/coresim.ts` compares CoreSim's hookless output with the PoolManager `Swap` event amounts. Those amounts are emitted before the hook's `afterSwap` return delta and exclude a `beforeSwap` return delta, so the gap is ~0 by construction and cannot show what a hook takes. Fix: measure what the **wallet actually paid and received**.
   - From the transaction receipt, sum ERC-20 `Transfer` logs from and to the wallet for the pool's two currencies to get the wallet's net input and net output.
   - Only score transactions with exactly one PoolManager `Swap` log (single-hop), where the wallet's net legs match the pool's two currencies. Show every other hooked swap as "multi-hop, not scored" rather than hiding it.
   - Native ETH legs do not emit `Transfer`: show such swaps as "native ETH leg, not scored" for now.
   - `take = coreOut - actualOut`, where `coreOut` comes from `CoreSimLens.simulate(key, zeroForOne, -netInput, limit)` at block N-1, and `takeBps = take * 10000 / coreOut`. Label it as measured: "received X; an exact hookless re-run of the pool at block N-1 gives Y". Keep the "approximate" badge when an earlier swap hit the same pool in the same block, and say that router fees, if any, also land in this gap.
2. **Wallet transactions without an indexer.** The user has no Alchemy key, and Blockscout's API sits behind a Cloudflare challenge (do not try to get around it). Replace `alchemy_getAssetTransfers` with plain `eth_getLogs` on ERC-20 `Transfer` events where the wallet is `from` (topic 1) or `to` (topic 2), over the newest window of blocks (default ~7 days of Base blocks), chunked to the public RPC's limits with retry and backoff, then dedupe transaction hashes. Remove the `needs-indexer` state and the Alchemy RPC schema. Show the scanned window on the page. Default RPC `https://base-rpc.publicnode.com`, fallback `https://mainnet.base.org`, `BASE_RPC_URL` overrides.

Also make the CoreSim runtime available without an env var: at build time, read `contracts/out/CoreSimLens.sol/CoreSimLens.json` (`deployedBytecode.object`) if present and embed it; keep "pending" when it is absent.

Prove it: `pnpm build` passes, and a local request to `/wallet/<address>` for a real Base wallet with a recent single-hop hooked v4 swap shows a scored row whose numbers you cross-check by hand against the receipt (paste the receipt transfer amounts and the lens output in your report). Find such a wallet from recent PoolManager Swap logs.
