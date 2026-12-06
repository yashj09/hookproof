# Hookproof

**Uniswap v4 hooks can change what a swap pays. Hookproof measures it on-chain.**

Half of all swaps into hooked v4 pools on Base arrive through UniversalRouter on behalf of people who never read the hook's code. Hookproof is an agent that picks the hooks routers already send strangers' swaps into, swaps a few dollars through each one, and proves in a single Base transaction:

- how the hook treated different senders (UniversalRouter, a fresh address, Uniswap's V4Quoter), on identical state;
- how much it returned compared with an **exact hookless re-run** of the same pool state.

Anyone can check their own past swaps, swap with a take limit that reverts if a hook takes more, bond a hook's honesty, and resolve any hook's latest verdict as `<hook>.hookproof.eth`.

Built from scratch at ETHGlobal Agentic Markets (December 2026), Building from Scratch track. Live demo: https://hookproof-three.vercel.app. Contracts run on Base Sepolia (below); the findings are read-only measurements of Base mainnet.

## Deployed (testnet demo)

Base Sepolia (chain 84532):

| Contract | Address |
|---|---|
| ProbeVerifier | `0x9fACA60275ad25DD4d16059BD5579f6F9971177D` |
| HookBond | `0xDD1877C45f1C475e185fE9C801fC6Aa1921A83C1` |
| CheckedSwap | `0xBbaf68caE67e5Bc41D1777d081E11904ab51ED77` |
| CoreSimLens | `0xcB78a080Df2420CE94339eFFbCfcF3A3C7Ed775F` |

The demo uses four hooks we deployed ourselves, with known behaviour, each with one pool of two test tokens (`contracts/deployments/base-sepolia.json`). Four probe transactions recorded these verdicts: honest hook 0%, fee taker 3.00% (bond slashed), router-only hook 0% through UniversalRouter after a fresh address was refused, sender-dependent hook 2.00% for a fresh address and 0% for UniversalRouter (bond slashed). See them live at https://hookproof-three.vercel.app/demo. We have not probed third-party hooks with real funds; the Base mainnet numbers below come from `eth_call` simulations only.

Sepolia ENSv2: `hookproof.eth`, resolver `0x1eD54613D2BB2249d1F79CAD2814e57477f854A5`. `<hook>.hookproof.eth` text records (`hookproof.takeBps`, `hookproof.verdict`, ...) and `prober.hookproof.eth` (ENSIP-26 records) resolve through the gateway at `/api/ccip`.

![Hookproof home](docs/screenshots/01-home.png)

| | |
|---|---|
| ![Findings](docs/screenshots/02-findings.png) | ![Hooks by cost](docs/screenshots/03-leaderboard.png) |
| ![Testnet demo verdicts](docs/screenshots/04-testnet-demo.png) | ![Agents and bounties](docs/screenshots/05-agents.png) |
| ![An agent running the loop over MCP](docs/screenshots/06-agent-mcp-loop.png) | ![Swap with a limit](docs/screenshots/08-swap-with-limit.png) |

Live: [site](https://hookproof-three.vercel.app) · [hooks by cost](https://hookproof-three.vercel.app/hooks) · [testnet demo](https://hookproof-three.vercel.app/demo) · [agents](https://hookproof-three.vercel.app/agents) · [swap with a limit](https://hookproof-three.vercel.app/swap) · [MCP endpoint](https://hookproof-three.vercel.app/api/mcp)

## Bring your own agent

Hookproof is a venue for agents. We run no model; your agent brings its own.

```sh
claude mcp add --transport http hookproof https://hookproof-three.vercel.app/api/mcp
```

Through the MCP server ([`mcp/`](mcp/README.md), hosted at `/api/mcp`, or locally over stdio with a testnet key) an agent can list pools and open bounties, quote a hook's cost, **commit a prediction**, **probe**, have a contract **score** the prediction, **claim a bounty**, and **swap with a limit**. The swap tool reads `<hook>.hookproof.eth` first and refuses flagged hooks unless told otherwise.

- **ProbeBounty** `0x514d3F8378d177911910055d2E1B94aFA205f6fA` (Base Sepolia): anyone funds a reward for a fresh verdict on a pool; the first agent to record one is paid by the contract.
- **PredictionBook** `0xa1d04F9DBc3E3ACe1f95DfC80D1866Dce62a2eea`: an agent commits its predicted hook cost before probing; the contract records the error.
- **Identity earned by work:** any address that has probed resolves as `<address>.prober.hookproof.eth` on Sepolia ENSv2, with its probes, slashes won, bounties and prediction accuracy read from the chain. `hookproof.eth` publishes `agent-endpoint[mcp]` (ENSIP-26), so agents can find the server through ENS.
- Leaderboard and open bounties: https://hookproof-three.vercel.app/agents

Proven on Base Sepolia by a scripted MCP client with a fresh wallet (`mcp/test/loop.mjs`): predicted 300 bps on the fee-taker pool, probed (measured 300 bps), scored (0 bps error), claimed 0.0005 ETH, then swapped on the honest pool under a 0.5% limit. That agent is `0x95a3dc92008226464364e0607339eb0833393e50.prober.hookproof.eth`. No third-party agent has used it yet, and we posted the first bounties ourselves.

## What we found on Base (read-only measurements, block 66,478,756)

From a 30-day scan of every v4 `Swap` on Base (`agent/data/spike-report.md`, reproducible with the `cast` commands in it):

- **41,318 hooked pools** received swaps; **29,406** of them got swaps routed by UniversalRouter or 0x Settler. UniversalRouter sent **50.7%** of the 4.79M swaps into hooked pools.
- **9 of the 40 most-routed hooked pools accept swaps only from UniversalRouter.** A fresh address, three 0x Settlers and Uniswap's own V4Quoter all revert in `beforeSwap`, so these pools cannot be quoted by the official quoter. Through UniversalRouter they return exactly the hookless output: they decide who may swap, and take nothing from swaps they allow.
- **3 of those 40 pools return more than 1% less than an exact hookless re-run, to every sender alike, and 8 of the top 200 do,** up to 4.62% on USDC/NARA (hook `0x07d8f2dfd121b10de3176deab6a8c0eaa2646acc`). Hook `0xe778b16562835045bf1752b4359c9bb405cfe8cc` on SPCXc/MARSBASE returns 3.00% less in both directions. A gap is a measurement, not an accusation: it can be a fee the hook charges or sets, or liquidity the hook supplies at a different price.

## How it works

```
agent (TypeScript)                  Base mainnet                               Sepolia
──────────────────                  ────────────                               ───────
scan PoolManager logs  ─┐
pre-screen by eth_call  ├─ rank ─▶  ProbeVerifier.probe()  ── one transaction ──▶ Verdict stored
LLM reads hook source   │           1. CoreSim: exact hookless output            │
  and predicts the take ┘           2. V4Quoter quote (on-chain call)            │
                                    3. execute-then-revert: fresh proxy vs       │
                                       UniversalRouter on identical state        ▼
                                    4. real swap (fresh proxy, or UR fallback)  CCIP-Read gateway ─▶ <hook>.hookproof.eth
                                    5. flags, take bps, HookBond slash
                                    CheckedSwap: swap that reverts above a take limit
```

- **CoreSim** (`contracts/src/CoreSim.sol`) re-runs v4-core's swap loop over `extsload` reads of PoolManager state, ignoring the hook. It is proven exact against real PoolManager swaps: 288 swaps across 12 hookless Base pools at a pinned fork block, including 747 initialized tick crossings, plus a 10,000-run fuzz suite.
- **ProbeVerifier** (`contracts/src/ProbeVerifier.sol`) runs the whole measurement in one transaction and stores a `Verdict` (`contracts/src/Verdict.sol`). Anyone can probe with their own funds; no owner can edit verdicts.
- **HookBond** (`contracts/src/HookBond.sol`) lets anyone bond a pool's declared take. A proven verdict above it, or a proven difference between two successful sender paths, slashes the bond to the prober. Refusals are recorded but never slashed, and take is measured at the PoolManager level so token transfer taxes are never blamed on the hook.
- **CheckedSwap** (`contracts/src/CheckedSwap.sol`) is the user-facing protection: swap, and revert if you receive more than `maxTakeBps` less than the exact hookless output.
- **The agent** (`agent/`) scans, pre-screens for free, asks an LLM to predict each hook's behaviour from its verified source, probes within a budget, and logs whether the measurement confirmed or refuted the prediction.
- **ENS** (`ens/`): a wildcard resolver on Sepolia ENSv2 answers `<hook>.hookproof.eth` text records (verdict, take bps, flags, probe tx, Base block) through EIP-3668. `prober.hookproof.eth` carries the agent's ENSIP-26 records.
- **Web** (`web/`): "Were you hooked?" for any Base wallet, a hook leaderboard, live verdict pages, and the take-limit swap.

## Where Uniswap is used (exact lines)

| What | File |
|---|---|
| Hookless simulation over `extsload` (`StateLibrary.getSlot0`, `getLiquidity`, `getTickLiquidity`, v4-core `SwapMath`) | [`contracts/src/CoreSim.sol#L41-L137`](contracts/src/CoreSim.sol#L41) |
| `PoolManager.unlock` + swap inside `unlockCallback` (execute-then-revert and the real swap) | [`contracts/src/ProbeProxy.sol#L35`](contracts/src/ProbeProxy.sol#L35), [`#L48`](contracts/src/ProbeProxy.sol#L48), [`contracts/src/ProbeSwap.sol`](contracts/src/ProbeSwap.sol) |
| On-chain V4Quoter call in the same transaction | [`contracts/src/ProbeVerifier.sol#L202`](contracts/src/ProbeVerifier.sol#L202) |
| UniversalRouter `V4_SWAP` / `SWAP_EXACT_IN_SINGLE` path and fallback | [`contracts/src/RouterProbe.sol#L38-L116`](contracts/src/RouterProbe.sol#L38) |
| The probe | [`contracts/src/ProbeVerifier.sol#L99`](contracts/src/ProbeVerifier.sol#L99) |
| Take-limited swap | [`contracts/src/CheckedSwap.sol#L42`](contracts/src/CheckedSwap.sol#L42) |
| Exactness proofs | [`contracts/test/CoreSimFork.t.sol`](contracts/test/CoreSimFork.t.sol), [`contracts/test/CoreSimFuzz.t.sol`](contracts/test/CoreSimFuzz.t.sol), [`contracts/test/ProbeFork.t.sol`](contracts/test/ProbeFork.t.sol), [`contracts/test/RouterFallbackFork.t.sol`](contracts/test/RouterFallbackFork.t.sol) |

Uniswap developer feedback: [`FEEDBACK.md`](FEEDBACK.md).

## Trust model

- Verdicts are written only by `ProbeVerifier` from what happened inside the probe transaction. There is no owner, admin or oracle that can edit them or move bonded funds.
- The probe's comparisons run on identical state inside one transaction, so they cannot be faked by front-running the measurement.
- **ENS answers are gateway-signed.** The resolver on Sepolia verifies a signature from the public gateway signer `0x769EE63Ad66764e1017D61B499e401b5d78FB7c3`. Every answer carries the Base block and the ProbeVerifier address, so anyone can check it against Base directly. A Sepolia name cannot verify Base mainnet state with storage proofs, which is why this part is signed rather than proven.
- Limits: a hook can key behaviour on `tx.origin` or gas price, which an in-transaction comparison cannot vary; one small probe size per pool is a sample, not a full curve.

## Run it

```sh
git clone --recursive https://github.com/yashj09/hookproof && cd hookproof
cp .env.example .env            # BASE_RPC_URL is optional; public Base RPC is the fallback

# contracts: build and prove CoreSim exact, then the probe suites (Base fork)
cd contracts && forge build && ./script/test-coresim.sh && FOUNDRY_PROFILE=deep forge test --match-contract CoreSimFuzzTest

# agent: scan, free pre-screen, report, dry-run probes on an anvil fork
cd ../agent && pnpm install && pnpm scan && pnpm prescreen && pnpm report && pnpm agent --dry-run

# ens: resolver tests and gateway end-to-end test on a Sepolia fork
cd ../ens && forge test && pnpm --dir gateway install && pnpm --dir gateway test

# web
cd ../web && pnpm install && pnpm build && pnpm start
```

## Built at the event

Every line of project code was written during the event, starting from an empty repository on Sat 5 Dec 2026 (see the commit history). Libraries: Uniswap v4-core, forge-std, viem, Next.js, shadcn/ui. The spec and every task brief given to coding agents are committed in [`specs/`](specs/); see [`AI_USAGE.md`](AI_USAGE.md).
