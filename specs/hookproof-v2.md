# Hookproof v2 spec (written during the event, Sat 5 Dec 2026)

Source: ideation round O-2a.v2, judged mean 8.4 / min 8.3 by model judges.

### 4.1 Hookproof (O-2a), best version v2: mean 8.4, min 8.3

**One-liner (v2).** An agent picks the Uniswap v4 hooks on Base that UniversalRouter and 0x already route strangers' swaps into, swaps real USDC through each one, and in the same transaction a contract proves how the hook treated the V4Quoter, UniversalRouter, 0x Settler and a fresh address, and how much it took against an exact hookless re-run of the pre-swap state. The result resolves as `<hook>.hookproof.eth`.

**How it works.** CoreSim is a deployed view library that re-runs v4-core's own swap loop over extsload reads of the pre-swap state, so anyone can replay any number at any block. ProbeVerifier, in one tx, snapshots state, calls the V4Quoter on-chain, runs a "sender matrix" of execute-then-revert sub-calls on identical state (UniversalRouter, 0x Settler, a fresh CREATE2 proxy), executes one real swap from a fresh proxy through a rotating relayer, compares everything with CoreSim and a Chainlink reference, and writes a verdict. Verdicts split into proven-in-tx (sender discrimination, take versus core, excess over a bonded declared fee) and replayable evidence (the gap to an agent quote committed at N-1). HookBond lets anyone bond a hook's honesty, slashed in the same tx by a proven verdict. CheckedSwap wraps UniversalRouter and reverts on proven classes. An ENSIP-10 wildcard on mainnet resolves hook and prober records from Base storage through CCIP-Read with storage proofs, so no gateway signer. Evidence plan: a mainnet differential in which CoreSim must equal real hookless Base swaps exactly, a 10k-run invariant suite, and a fork corpus of at least 25 real hooks.

**Real outside actors.** Strangers' hooks run inside our tx and take or do not take real USDC. Strangers' LPs take the other side. Strangers' routed swaps fill the "Were you hooked?" page, which recomputes what each hook took from any Base wallet. All of these need no outreach. The judges' consistent objection: these strangers are counterparties and data subjects, not callers of our contract. Bounty hunters, bonders and CheckedSwap integrators all need outreach.

**Sponsor fit.** Uniswap is deep and structural in every judge's view (PoolManager.unlock, on-chain V4Quoter, extsload, UniversalRouter as a sender path) and speaks to the public Uniswap vs 0x routing dispute. Sponsor odds for Uniswap ranged from 35-45% (E) to 60-70% (S) for a top 3. ENS is technically deep (signer-free storage-proof CCIP-Read) but judged moderate: the names belong to hooks, not agents, and a router can read the Base ledger directly, so it partly fails the delete test. Hedera is correctly not targeted.

**Scores by version.**

| Version | Judge | T | O | P | U | W | D | Overall |
|---|---|---|---|---|---|---|---|---|
| v1 (O-2a) | E | 9 | 8.5 | 7.5 | 8 | 8.5 | 8.5 | 8.3 |
| v1 | S | 8.5 | 8.5 | 7 | 8 | 8.5 | 8.5 | 8.2 |
| v1 | P | 9 | 8.5 | 7 | 8 | 8.5 | 8.5 | 8.3 |
| v2 (O-2a.v2) | E | 9 | 8.5 | 7.5 | 8 | 8.5 | 8.5 | 8.3 |
| v2 | S | 9 | 9 | 7.5 | 8.5 | 8.5 | 8.5 | 8.5 |
| v2 | P | 9 | 9 | 7.5 | 8.5 | 8.5 | 8.5 | 8.5 |
| v3 (O-2a.v3) | E | 9 | 9 | 6.5 | 8 | 8 | 8 | 8.1 |
| v3 | S | 9 | 9 | 6.5 | 8 | 7.5 | 8 | 8.0 |
| v3 | P | 9 | 9 | 6.5 | 8 | 8 | 8 | 8.1 |

Means: v1 8.3 (min 8.2), v2 8.4 (min 8.3), v3 8.1 (min 8.0). Self-scores were 8.5, 8.8 and 8.8.

**What changed and how the scores moved.**
- *v1 to v2 (+0.1 mean).* Targeting was restricted to hooks whose pools show Swap events sent by UniversalRouter or 0x Settler, answering "who would route there anyway?". The single quote-mismatch class became the in-tx sender matrix, with probes from fresh proxies through rotating relayers. Tick-crossing math became CoreSim with a mainnet differential. A prober subtree gave ENS an agent identity. The UI shows proof lag honestly. The "Were you hooked?" page moved real strangers' swaps onto the first screen. Two judges raised O to 9 and U to 8.5. P stayed at 7.5 because no stranger calls the contract.
- *v2 to v3 (-0.3 mean).* To fix theme fit ("it's an auditor, not a market"), the agent became an underwriter selling per-swap cover through a CoverBook, paid in the same tx by contract math. Exact three-way fee attribution (LP, protocol, hook) with a hint-and-verify effective fee and a DeclaredFeeRegistry stopped honest dynamic-fee hooks from being flagged. An OpcodeScreen removed origin and gasprice triggers from coverable hooks. The engineering improved, but all three judges dropped P to 6.5 and W fell: the cover market has no buyers. Honest hooks need no cover, dishonest ones are refused, routers avoid hooked pools for free, and the free read page undercuts the paid product. Self-dealing through owner-mutable storage caps the book permanently. This was the clearest lesson of the round: bolting a market onto a measurement engine to fix theme fit cost more than it gained.

**Reasoning.** All three judges called v2 the hardest and most defensible engineering of the round and the first idea squarely inside a live mainnet controversy. The WOW ("caught a hook lying to Uniswap's own quoter, with one Base tx as proof") is a stranger's behaviour, not our revert. The trust story has no gateway signer, no arbiter and an owner Safe that cannot edit verdicts.

**Differentiation.** Against 0x's private classifier (off-chain, results private, no remedy), the Uniswap Labs allowlist ("not a security audit"), optional per-hop slippage in UniversalRouter (caps a loss, no attribution), Brevis/ClearTrace simulations, field entry HookGuard (off-chain verdicts sold over x402) and our earlier HookCheck (bytecode heuristics): Hookproof measures with real money, against identical-state counterfactual sender paths, and publishes a replayable on-chain result that a bond can settle on. A GitHub search found no on-chain hook prober.

**Case against.** The WOW depends on a spike that may fail: a hook that still receives router-sent stranger flow and discriminates by sender inside one tx, after 0x's public study. Much of 0x's "malicious" share is likely disclosed launchpad fees or honeypots, and sophisticated hooks key on gasprice or tx.origin, which in-tx proofs cannot catch. Stranger losses are bounded by their own slippage settings. Without a live catch the product is "an exact v4 simulator plus a public fee report". The agent is largely a ranked scan queue, because the free eth_call pre-screen does most of the work. Publishing take numbers about named stranger contracts carries reputational risk if CoreSim is wrong even once. Scope is the largest of the three.


---

# Hookproof v2: build plan for ETHGlobal Agentic Markets (Sat 5 – Sun 6 Dec)

## Context

Four ideation runs (about 92 ideas) produced no idea scoring 9. The best was **Hookproof v2** (mean 8.4 / min 8.3, spec in `ethglobal-agentic-markets/classic/07-opus-round.md` §4.1). The user chose to build the **full v2**, on the **Building from Scratch** track, in two days (tonight and Sunday). Submission closes **Sun 6 Dec 22:30 IST**; we target **20:30**.

Roles: **I orchestrate**, writing lane briefs, reviewing, testing, committing and doing on-chain operations. **Codex `gpt-6.2-sol` at `reasoningEffort: high`** writes the code through `delegate_task`.

**What Hookproof is.** An agent picks the Uniswap v4 hooks on Base that UniversalRouter and 0x already route strangers' swaps into. It swaps real USDC through each one. In the same transaction, a contract proves:
- how the hook treated different senders (the V4Quoter, UniversalRouter, a fresh address, and 0x Settler as a stretch);
- how much it took, compared with an exact hook-free re-run of the pre-swap state.

Verdicts resolve as `<hook>.hookproof.eth`. A "Were you hooked?" page shows any Base wallet what hooks took from its own swaps.

**User decisions (5 Dec, 20:10 IST):**
- Reactive is done or dropped, so tonight is full focus.
- Swaps on **Base mainnet**; **ENS on Sepolia (ENSv2) with gateway-signed CCIP-Read**, disclosed honestly as a trusted gateway signer.
- I create the **public repo `yashj09/hookproof`**.
- If the sender-discrimination spike finds nothing, **continue with an honest pitch**: on-chain, replayable measurement of what hooks take, plus bonds and checked swaps. No "caught a liar" claim.

## Repo and layout

Local path: `/Users/yashj/dev/hackathons/dec-2026/ethglobal-agentic-markets/hookproof/`. It's a fresh monorepo. The first commit comes after kickoff and contains no code from SkewBook or any other prior project.

```
contracts/   Foundry, Base mainnet: CoreSim, ProbeVerifier, ProbeProxy, HookBond, CheckedSwap
ens/         Foundry, Sepolia: HookproofResolver (ENSIP-10 wildcard + EIP-3668 OffchainLookup, verifies the gateway signature)
agent/       TS + viem: hook scanner, pre-screen, ranking/budget, LLM hypothesis, probe executor
web/         Next.js on Vercel (shadcn, per CLAUDE.md): "Were you hooked?", hook verdict pages, ENS lookup, CCIP-Read gateway route (/api/ccip)
specs/       the 07 spec + lane briefs (declared in AI_USAGE.md)
README.md  FEEDBACK.md  AI_USAGE.md
```

Delegation rules:
- No git worktrees (user memory). Lanes run in parallel only in **disjoint folders** of the main checkout. Lanes inside `contracts/` run one at a time.
- Delegates **don't commit, push, hold keys or send transactions**. I review each diff, run the tests, then commit and push.
- Secrets live in a gitignored `.env`, collected through `request_secret`.

## Components (acceptance criteria)

1. **CoreSim** (`contracts/src/CoreSim.sol` plus the deployed `CoreSimLens`). Re-runs v4-core's swap loop over `extsload` reads: slot0, liquidity, tick bitmap and ticks, including tick crossings and the LP fee. **Acceptance:** a fork differential gives an exact match on 200 or more real hook-free Base swaps, including crossing ones.
2. **ProbeVerifier and ProbeProxy.** In one tx, it snapshots state and calls the V4Quoter on-chain. It then runs a sender matrix of execute-then-revert sub-calls on identical state:
   - UniversalRouter;
   - a fresh CREATE2 proxy;
   - 0x Settler (stretch).

   Then it makes one real swap from a fresh proxy and compares everything with CoreSim. It records a verdict: proven sender discrimination, take versus core, and excess over the declared fee. It stores the verdict in a registry and emits an event. **Acceptance:** fork tests with a mock "honest" hook, a fee-taking hook and a sender-discriminating hook each produce the right verdict. A Base mainnet probe tx exists.
3. **HookBond.** Anyone can bond a hook's declared fee. The bond is slashed in the same tx by a proven verdict that exceeds it, and the slash pays the prober. **CheckedSwap** wraps UniversalRouter and reverts on proven verdict classes.
4. **Agent.** It runs these steps in order:
   1. Scan Base PoolManager `Initialize` and `Swap` logs for hooked pools whose swap `sender` is UniversalRouter or 0x Settler.
   2. Pre-screen each pool for free with `eth_call` and state overrides, varying the sender.
   3. Rank the pools and allocate the USDC budget and probe size.
   4. Ask the LLM to read the hook's verified source and predict its take. This is the hypothesis.
   5. Probe through rotating relayers to measure the actual take.
   6. Write a plain-English verdict note and schedule re-probes.

   **Acceptance:** 25 or more real Base mainnet probes and a fork corpus of 25 or more real hooks.
5. **ENS (Sepolia ENSv2).** Register `hookproof.eth` and set `HookproofResolver`, a wildcard resolver:
   - `<hook>.hookproof.eth` → text records (verdict, take in bps, probe tx, Base block) served by the `/api/ccip` gateway, which reads the Base registry and signs the response;
   - `prober.hookproof.eth` → ENSIP-26 agent records (`agent-context`, `agent-endpoint[web]`).

   The page shows the Base block and slot so anyone can check the gateway's answer. **Acceptance:** resolves through UniversalResolverV2 from a fresh client.
6. **Web.** Shows "Were you hooked?": enter a wallet or ENS name, see its v4 swaps, and see the take per swap from a CoreSim `eth_call` at block N-1. Also has a hook leaderboard, verdict pages with tx links, and the ENS lookup. **Acceptance:** loads on Vercel with no wallet connected.
7. **Quality.**
   - A 10k-run invariant suite on CoreSim.
   - The README links the exact Uniswap lines.
   - `FEEDBACK.md` plus the Uniswap form (user).
   - `AI_USAGE.md` (Codex wrote the code under my orchestration; specs committed).
   - Verdict wording stays factual (measured versus re-run), never "malicious".

## Schedule (IST)

**Day 1, Sat 5 Dec, 20:30–02:30**

| Time | Who | Work | Gate |
|---|---|---|---|
| 20:30–21:00 | me | Create the repo and scaffold. Commit specs and stubs. `request_secret`: Alchemy key (Base and Ethereum archive), the Base prober/deployer key. **You fund it** with about 0.02 ETH and $100 USDC on Base | |
| 21:00–22:30 | Codex A (`agent/`) | Scanner and pre-screen spike. Report the hooked pools with router flow, and any sender discrimination | **G1 22:30**: report. Either way, continue |
| 21:00–02:00 | Codex B (`contracts/`) | CoreSim, Lens, fork differential and invariants | **G2 02:00**: exact match on 200+ swaps |
| 22:30–02:00 | Codex C (`web/`) | Next/shadcn shell; "Were you hooked?" read path against the CoreSim interface I define first | |
| 02:00–02:30 | me | Review, test, commit, push. Write the Day 2 briefs | |

**Day 2, Sun 6 Dec, 09:00–20:30**

| Time | Who | Work | Gate |
|---|---|---|---|
| 09:00–13:00 | Codex B | ProbeVerifier, ProbeProxy, sender matrix, HookBond, CheckedSwap, mock-hook fork tests | **G3 13:00**: deployed on Base mainnet (I deploy) |
| 09:00–12:00 | Codex D (`ens/`, `web/api/ccip`) | Resolver, gateway, registration script. I register `hookproof.eth` on Sepolia | **G4 12:00**: resolves from a fresh client |
| 12:00–15:30 | Codex A | Agent probe loop and LLM hypothesis; 25+ mainnet probes; fork corpus | |
| 13:00–16:00 | Codex C | Verdict pages, leaderboard, ENS lookup; deploy to Vercel | |
| 16:00–17:30 | me + Codex | README (Uniswap line links), FEEDBACK.md, AI_USAGE.md, clean-browser run. **You submit the Uniswap feedback form** | |
| 17:30–19:00 | you | Video, 3:00–3:40, your own voice, from my script | |
| 19:00–20:30 | you + me | **You fill in the ETHGlobal form**: pick Uniswap and ENS, link the live demo. I tag `ethglobal-final`. Freeze | Submit by 20:30 |

**Cut order if behind:** 0x Settler path → CheckedSwap → HookBond → ENS (Uniswap-only fallback). CoreSim exactness, ProbeVerifier, real probes, the web page and the video are never cut.

## What I need from you during the build

- Keys through the secret prompt.
- Funding the prober wallet (about $100–150 total on Base).
- Approval before the first mainnet deploy and before probe spending goes above $50.
- The Uniswap feedback form, the video and the ETHGlobal form (I never submit forms).

## Verification

- `forge test` on a Base fork:
  - CoreSim differential, exact on 200+ real swaps;
  - 10k-run invariants;
  - mock-hook verdict tests;
  - fork corpus of 25+ real hooks.
- Base mainnet: verify the ProbeVerifier, HookBond and CheckedSwap contracts on Basescan. 25+ probe txs, with each verdict cross-checked against an independent `eth_call` replay.
- Sepolia: `cast` / viem resolution of `<hook>.hookproof.eth` and `prober.hookproof.eth` through UniversalResolverV2 from a clean client.
- Web: open the Vercel URL in a clean browser with no wallet. Run "Were you hooked?" on a real stranger wallet that has hooked swaps and check the numbers against Basescan.
- Before submitting, run my own pass with the ETHGlobal Judge skill (`~/.t3/scratch/.../ethglobal-judge/skill`) over the repo: onchain reality, built-at-event, sponsor depth.
