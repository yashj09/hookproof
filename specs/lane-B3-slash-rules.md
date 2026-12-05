# Lane B3: make slashing robust before mainnet

Folder: `contracts/`. Read specs/lane-common.md, specs/interfaces.md and the committed ProbeVerifier, ProbeProxy, ProbeSwap, RouterProbe, HookBond, CheckedSwap and test/ProbeFork.t.sol first.

The orchestrator decided three rule changes. Implement them and keep every existing test passing (adjust tests only where the rule change requires it, and say which).

1. **Measure take at the PoolManager level.** The real swap's output for verdict purposes is the output side of the caller `BalanceDelta` returned by `PoolManager.swap` (this already includes hook `beforeSwap`/`afterSwap` return deltas). Use it as `Verdict.actualOut` and for `takeVsCore`, `takeBps`, `TAKE_OVER_CORE`, `EXCEEDS_DECLARED`, `QUOTE_MISMATCH` and slashing. Keep the delivered balance change too, in a new `deliveredOut(probeId)` view (a mapping next to `pathFailures`), so a fee-on-transfer token's effect is visible but is never blamed on the hook. Do not change the `Verdict` struct layout (other lanes decode it).
2. **Refusals are recorded, not slashed.** `SENDER_DISCRIMINATION` still gets set as today (outputs differ, or exactly one sender path refused), but a probe is slashable for sender discrimination only when both the fresh path and the UniversalRouter path succeeded and their outputs differ beyond tolerance. A refusal alone never slashes.
3. **Bonds are per pool.** `HookBond` bonds are keyed by `poolId` (the bond records the hook too), each with its own `declaredTakeBps`; `exceedsDeclared` and `slash` take the pool id from the verdict. Delayed withdrawal and the no-owner rule stay.

New tests on the Base fork:
- A pool whose token charges a 1% transfer fee, with an honest hook: verdict `takeBps` 0, no `TAKE_OVER_CORE`, no slash, and `deliveredOut` below `actualOut`.
- A hook that refuses the UniversalRouter path but treats the fresh path normally: `SENDER_DISCRIMINATION` set, path failure recorded, bond not slashed.
- A bond on pool A is not slashed by a bad verdict on pool B behind the same hook.

`forge test` for all suites must pass (the CoreSim fork and deep fuzz included). Update `script/Deploy.s.sol` if constructor wiring changed and dry-run it on a local anvil fork again.
