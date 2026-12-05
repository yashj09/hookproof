# Lane A (Day 1): hook scanner and sender pre-screen spike

Folder: `agent/` (TypeScript, pnpm, viem, tsx). A small Foundry sub-project for one helper contract may live in `agent/probe-helper/`.

Goal: answer, with real Base mainnet data, two questions by ~22:30 IST. (1) Which hooked v4 pools receive swaps routed by UniversalRouter and 0x Settler, and how much? (2) Does any of them give a different swap output depending on who the sender is?

1. **Scan.** From PoolManager `Initialize` logs, build every pool with a non-zero hook. From `Swap` logs over the last 30 days, count swaps per pool by `sender` (the `sender` topic is the contract that called PoolManager). UniversalRouter is `0x6ff5693b99212da76ad316178a184ab56d299b43`. Discover the current 0x Settler addresses from the top senders (Settler contracts rotate; identify them by bytecode or name lookup and say how). Chunk `eth_getLogs` to the provider's limits, cache raw logs to `agent/data/cache/` (gitignored), and make the scan resumable. Output `agent/data/hooked-pools.json` using the `HookedPool` shape in specs/interfaces.md, sorted by router plus Settler flow.
2. **Pre-screen, zero spend.** For the top 40 pools by routed flow, run `eth_call` simulations at the latest block with a small exact-input amount in both directions:
   - `V4Quoter.quoteExactInputSingle` (`0x0d5e0f971ed27fbff6c2837bf31316121532048d`).
   - A helper contract (write it in `agent/probe-helper/`) that calls `PoolManager.unlock`, does `swap` inside `unlockCallback`, and reverts with the `BalanceDelta` before settling, so no tokens are needed. Catch the revert and decode the delta. Run the same helper with a **state override that places its bytecode at the UniversalRouter address**, at each discovered **0x Settler address**, and at a **fresh random address**, so the hook sees each of those as the PoolManager `sender`. Also vary `from` (tx.origin).
   - Record per pool: quoter output, output per sender path, whether any path reverted (a refusal is also sender-dependent behaviour), and `senderDependent`.
3. **Report.** Write `agent/data/spike-report.md`: totals, the top pools with routed flow, every pool where outputs differ by sender beyond rounding, with the exact eth_call inputs so the orchestrator can reproduce it with `cast`. State plainly if no sender-dependent pool exists.

Scripts: `pnpm scan`, `pnpm prescreen`, `pnpm report`. Keep data files small enough to commit (`hooked-pools.json`, `spike-report.md`); raw caches stay ignored.
