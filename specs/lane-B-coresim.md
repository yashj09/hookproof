# Lane B (Day 1): CoreSim, the exact hookless swap simulator

Folder: `contracts/` (Foundry). Dependencies through `forge install`: Uniswap/v4-core, forge-std (add v4-periphery only if you need it).

Goal: a Solidity view library that reproduces v4-core's swap result for any pool from live PoolManager state, ignoring the hook, and is proven exact against real PoolManager execution on a Base fork.

1. `src/CoreSim.sol` (library) and `src/CoreSimLens.sol` implementing `ICoreSimLens` from specs/interfaces.md. The lens hard-codes the Base PoolManager address as a constant (not an immutable), so its deployed bytecode works when injected with an `eth_call` state override.
2. Read state only through `extsload` (use v4-core's `StateLibrary`): slot0 (sqrtPrice, tick, protocolFee, lpFee), liquidity, tick bitmap words, tick liquidityNet. Mirror `Pool.swap` exactly: the step loop, `nextInitializedTickWithinOneWord` over bitmap words read via extsload, `SwapMath.computeSwapStep`, tick crossing with liquidityNet, protocol fee composition with `ProtocolFeeLibrary`, exact-in and exact-out, price limits. Return deltas with the same sign convention as `PoolManager.swap`'s `BalanceDelta` for a pool with no hook deltas.
3. **Differential test on a Base fork** (`test/CoreSimFork.t.sol`): pick at least 10 real Base pools with **no hook** and real liquidity (find them from `Initialize` logs; pin a recent fork block number in the test). For each, for both directions, exact-in and exact-out, and amounts from tiny to large enough to cross several ticks, run CoreSim first, then execute the real swap through a test locker contract (`unlock` → `swap` → read the delta, then revert or settle with `deal`ed tokens), and assert **exact equality** of amount0, amount1, sqrtPriceX96After and tickAfter. At least 200 cases in total, including tick-crossing ones (report how many crossed).
4. **Fuzz/invariant test without a fork** (`test/CoreSimFuzz.t.sol`): deploy a fresh v4 PoolManager in the test, create pools with random fee, tick spacing and several random positions, then fuzz direction, exact-in/out, amount and price limit, asserting CoreSim equals executed swaps. Configure 10,000 runs in `foundry.toml` under a profile (`FOUNDRY_PROFILE=deep`) and keep the default profile fast.
5. Report gas per `simulate` call for a non-crossing and a 5-tick-crossing swap.

`forge build` and `forge test` must pass; the fork test reads `BASE_RPC_URL` from the environment (load the repo-root `.env`).
