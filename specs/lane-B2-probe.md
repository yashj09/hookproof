# Lane B2: ProbeVerifier, ProbeProxy, HookBond, CheckedSwap

Folder: `contracts/` (Foundry, submodules already pinned: v4-core, forge-std). CoreSim and CoreSimLens exist and are proven exact; reuse `CoreSim.simulate`. Read specs/lane-common.md, specs/hookproof-v2.md (§ "How it works") and specs/interfaces.md (the `Verdict` struct and flags) first.

Context: Hookproof measures what public Uniswap v4 hooks on Base do to a swap. Anyone can run a probe with their own funds (permissionless), so strangers can use the contract directly. A probe spends a small real amount (about $1 to $5) and returns the output to the caller.

## Contracts

1. **`ProbeVerifier.sol`**. `probe(PoolKey key, bool zeroForOne, uint128 amountIn, bytes hookData) payable returns (uint32 probeId)`. In one transaction:
   1. `coreOut` from `CoreSim.simulate` on the current state, exact input.
   2. `quoterOut` from an on-chain call to V4Quoter `quoteExactInputSingle` (address in interfaces.md); treat a revert as "quoter refused" and record it.
   3. **Sender matrix, execute-then-revert on identical state.** Each sub-call runs inside `try` against a helper that performs the swap and then reverts with the measured output, so state is unchanged afterwards:
      - **Fresh path.** A `ProbeProxy` deployed with CREATE2 under a fresh salt calls `PoolManager.unlock`, swaps in `unlockCallback`, and reverts with the `BalanceDelta` plus any hook delta it can observe, before settling.
      - **Router path.** A helper that holds the input for the duration of the sub-call (moved in inside the reverting frame), approves Permit2 and UniversalRouter, calls `UniversalRouter.execute` with a `V4_SWAP` of `SWAP_EXACT_IN_SINGLE`, `SETTLE_ALL`, `TAKE_ALL`, measures the tokens it received, and reverts with that amount. The hook therefore sees UniversalRouter as the PoolManager `sender`.
      - 0x Settler path: out of scope for now; leave a clean extension point.
   4. **Real swap** from another freshly created `ProbeProxy`: pull `amountIn` from `msg.sender` (ERC-20 via `transferFrom`, or `msg.value` for native ETH pools where `currency0 == address(0)`), swap through PoolManager, settle and take properly, and send the output to `msg.sender`. `actualOut` is the **balance change actually delivered**, so `afterSwap` return deltas and anything else the hook does are captured.
   5. Build the `Verdict` from interfaces.md: `takeVsCore = coreOut - actualOut`, `takeBps` floored at 0, flags `SENDER_DISCRIMINATION` (fresh vs router outputs differ beyond 1 wei per 1e6 of output, or exactly one path reverted), `QUOTE_MISMATCH` (quoter vs actual differ beyond the same tolerance), `TAKE_OVER_CORE` (takeBps above a constant tolerance, e.g. 1 bp, to absorb rounding), `EXCEEDS_DECLARED` (from HookBond). Store per hook (`verdicts(hook, i)`, `verdictCount(hook)`, `latest(hook)`), emit `Probed(hook, poolId, probeId, prober, flags, takeBps)`.
   - Guard against reentrancy from hook code with a transient-storage lock. Hooks are untrusted code that runs inside our transaction.
2. **`HookBond.sol`**. Anyone posts a bond in ETH for a hook with a `declaredTakeBps` (the hook's claimed extra take over a hookless pool, often 0). `ProbeVerifier` calls `slash(hook, probeId)` when a verdict's `takeBps` exceeds `declaredTakeBps` plus tolerance, or when `SENDER_DISCRIMINATION` is proven; the bond goes to the prober who produced the proof. Withdrawals need a delay (e.g. 3 days) during which the bond is still slashable. Only the configured ProbeVerifier can slash. No owner path that moves bonded funds.
3. **`CheckedSwap.sol`**. A minimal single-hop exact-input v4 swapper for users: `swap(PoolKey key, bool zeroForOne, uint128 amountIn, uint16 maxTakeBps, uint128 minOut)`. It computes `coreOut` with CoreSim before swapping, executes, and **reverts if the delivered output is below `coreOut * (10000 - maxTakeBps) / 10000`** or below `minOut`. It also reverts up front if the hook's latest verdict carries `SENDER_DISCRIMINATION`. This is the live protection primitive: "swap, but revert if the hook takes more than N bps versus an exact hookless re-run."

Keep everything permissionless, with no owner that can edit verdicts or move user funds. A deploy-time wiring of ProbeVerifier ↔ HookBond is fine (immutable).

## Tests (Base fork, pinned block)

Deploy mock hooks on the fork at addresses whose low bits carry the right v4 permission flags (mine a CREATE2 salt or `vm.etch` at a flag-correct address), initialise pools on the real Base PoolManager with liquidity you add, and prove the verdicts:
- `HonestHook` (no deltas): flags 0, `takeBps` 0, `actualOut == coreOut`.
- `FeeTakerHook` (`afterSwap` return delta taking 1% of output): `TAKE_OVER_CORE`, `takeBps` about 100; quoter agrees with actual (no `QUOTE_MISMATCH`).
- `SenderDiscriminatorHook` (takes 2% unless the PoolManager sender is UniversalRouter or V4Quoter): `SENDER_DISCRIMINATION` and `QUOTE_MISMATCH` set; HookBond slashed to the prober.
- `CheckedSwap` reverts against FeeTaker with `maxTakeBps = 50` and succeeds with `maxTakeBps = 150`; reverts up front on the discriminator after its verdict.
- One probe against a **real hooked pool on Base** at the fork block (pick one with UniversalRouter flow from PoolManager `Swap` logs), asserting only that the probe completes and the verdict fields are internally consistent.
- Reentrancy: a hook that calls back into `probe` reverts cleanly.

Also add `script/Deploy.s.sol` (Base mainnet: ProbeVerifier, HookBond, CheckedSwap, CoreSimLens) that reads the deployer from `--account`/`--private-key` flags at run time. Do not run it against mainnet; run it against a local anvil fork of Base and paste the output.

`forge build` and `forge test` (all suites, including the existing CoreSim suites) must pass. Report gas for one full probe.
