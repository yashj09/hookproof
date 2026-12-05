# Uniswap developer feedback

Written while building Hookproof at ETHGlobal Agentic Markets (Dec 2026). Hookproof measures, on Base mainnet, what a v4 hook does to a swap compared with an exact hookless re-run of the same pool state. Everything below comes from things we hit while building it.

## What worked well

- **`extsload` plus `StateLibrary`.** Reading slot0, liquidity, the tick bitmap and tick liquidity straight from PoolManager made an exact hookless simulator possible in about 140 lines (`contracts/src/CoreSim.sol`). It matched real PoolManager swaps exactly on 288 Base swaps across 12 pools, including 747 initialized tick crossings.
- **The unlock/callback model.** Doing a swap inside `unlockCallback` and reverting with the delta before settling gives a clean, free "what would this hook do" measurement. We use it for sender-path comparisons.
- **V4Quoter as an on-chain call.** Calling it from a contract inside the same transaction as a real swap let us compare quote and execution on identical state.

## Friction and suggestions

1. **No standard way to know what a hook takes.** A user, a router or an agent cannot learn, before or after a swap, how much of the output a hook's `beforeSwap`/`afterSwap` return deltas removed compared with the pool's own curve. We had to build CoreSim to get the counterfactual. A canonical "hookless quote" view in v4-periphery (or a field in the quoter result separating curve output from hook deltas) would make hook behaviour auditable by default.
2. **The `Swap` event excludes hook deltas.** Its amounts are emitted before `afterSwap` return deltas and do not include `beforeSwap` return deltas. Our first web version compared CoreSim with the `Swap` event and always saw a gap of zero, which hid exactly what we were measuring. A separate event (or fields) for hook deltas would stop analytics tools from silently under-reporting what hooks take.
3. **Hooks can make pools unquotable.** On Base, 9 of the 40 hooked pools with the most UniversalRouter flow (one shared hook bytecode) accept swaps only when the PoolManager `sender` is UniversalRouter. V4Quoter, 0x Settlers and any other contract revert in `beforeSwap`. Such pools cannot be quoted by the official quoter, which matters for routers and agents that quote before executing. Guidance or a hook-permission convention for "router allowlist" behaviour, and a quoter mode that reports the refusal explicitly, would help.
4. **Sender identity is the router, not the user.** Because hooks see the immediate PoolManager caller, a hook can treat UniversalRouter, aggregators and direct callers differently while the end user never sees it. Documenting this clearly for hook reviewers and users would help.
5. **`PositionManager.poolKeys` uses a truncated id.** It is easy to get the wrong key without checking the full pool id hash afterwards. We added a hash check; the docs could call this out.
6. **Pool discovery on public RPC.** Many public Base endpoints refuse `eth_getLogs` over old ranges or without an address filter, so recovering pool keys for older pools needs an archive node. A lightweight pool-key registry view (pool id to key) would remove this dependency.
7. **UniversalRouter `V4_SWAP` encoding.** Building `SWAP_EXACT_IN_SINGLE` / `SETTLE_ALL` / `TAKE_ALL` by hand in Solidity took trial and error. A small Solidity helper library for common plans, mirroring the SDK, would save time.
8. **Base block time.** Base now produces a block about every 0.2 s. Docs and examples that assume 2 s blocks lead to windows 10 times too short. Deriving windows from timestamps fixed it.
