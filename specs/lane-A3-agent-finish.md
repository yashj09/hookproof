# Lane A3: finish the probe agent (continues interrupted lane A2)

Folder: `agent/`. Read specs/lane-common.md, specs/interfaces.md, specs/lane-A2-agent.md (the original brief), the committed agent code (`src/agent.ts`, `src/contracts.ts`, `src/hypothesis.ts`, `src/feed.ts`, `src/coresim.ts`, `src/prescreen.ts`) and `agent/data/spike-report.md`.

Lane A2 was interrupted. Already done and committed: CoreSim in the pre-screen (re-run at block 66478756, report section "Hookless re-run"), and first versions of the agent, hypothesis and feed modules. `pnpm check` passes. Not done: proof that the agent loop works, `agent/data/web-feed.json`, and a final report.

The contracts changed since A2 started: ProbeVerifier now has `realPath(probeId)` (0 = fresh proxy, 1 = UniversalRouter fallback when the hook refuses the fresh proxy), `deliveredOut(probeId)`, `pathFailures(probeId)`, and HookBond bonds are keyed by `poolId`. Make the agent read and log these.

Do:
1. Review the A2 modules against the A2 brief and fix gaps (ranking inputs, budget limits `PROBE_MAX_USD` / `PROBE_BUDGET_USD`, hypothesis step skipped with a logged reason when `ANTHROPIC_API_KEY` is unset, confirm/refute log in `agent/data/probes.jsonl`, measured plain-English notes, `--dry-run` default and `--live` required for mainnet).
2. **Prove the loop on a local anvil fork of Base:** deploy the committed contracts there with forge using `--root <repo>/contracts --out <repo>/agent/data/cache/forge-out --cache-path <repo>/agent/data/cache/forge-cache` and `FOUNDRY_BROADCAST` under `agent/data/cache/` (never default paths inside contracts/), fund the anvil dev account, and run `pnpm agent --dry-run` for 3 probes: one ELEVATE router-only pool (expect `realPath = 1`, gap 0), the SPCXc/MARSBASE pool with hook `0xe778b16562835045bf1752b4359c9bb405cfe8cc` (expect about 300 bps take), and one pool with gap 0. Paste the output and the resulting `probes.jsonl` lines.
3. Write `agent/data/web-feed.json` (top 200 hooked pools: pool key, hook, routed flow, pre-screen outcome per sender path, CoreSim gap in bps, refusal pattern, latest probe if any), under 500 KB, via `pnpm feed`.
4. Never send a mainnet transaction. Never read or print a real private key; on anvil use its well-known dev account only.

Finish with the final report from lane-common.md.
