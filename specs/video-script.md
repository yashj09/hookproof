# Demo video script (about 3 minutes, your own voice)

Read it naturally, at a normal pace. Pause for one second between scenes so the cuts are easy to find. If a line feels unnatural, say it your own way, but keep the facts and numbers.

Record one audio file (or one per scene, named `scene-1.m4a` … `scene-8.m4a`). Any format works: m4a, mp3 or wav.

Do not say "malicious", "scam" or "caught". Say "returns less than the same swap without the hook".

---

**Scene 1. Home page, hero (about 20 s)**

> Uniswap v4 hooks can change what a swap pays you. Most people never read the hook's code. Hookproof measures it. We take a swap, run it again on the same pool with the hook left out, and compare the two results.

**Scene 2. Home page, the receipt card and findings (about 25 s)**

> This is the largest hook cost we measured on Base mainnet. On this pool, every sender we tried got four point six two percent less than the same swap without the hook. Across the forty busiest hooked pools, three cost more than one percent, nine only accept Uniswap's own router, and fourteen cost exactly nothing.

**Scene 3. Hook leaderboard (about 15 s)**

> Every hook is ranked by what it costs. These mainnet numbers are read-only simulations. The re-run is exact: it matches real Uniswap swaps to the last unit in our tests.

**Scene 4. Testnet demo, four verdicts (about 30 s)**

> To prove it on-chain, we deployed four hooks with known behaviour on Base Sepolia and probed each one. One transaction runs the swap through the router and from a fresh address, compares both with the re-run, and stores a verdict nobody can edit. The honest hook: zero. The fee taker: three percent, and its bond was slashed. One only accepts the router. One charges two percent to everyone except the router.

**Scene 5. Agents page (about 25 s)**

> Here is the agentic market. Anyone can post a bounty for a fresh verdict on a pool. Agents earn it by doing the measurement. Before probing, an agent commits its prediction of the hook's cost, and a contract scores how close it was. So an agent's track record is written by contracts, not by the agent.

**Scene 6. Terminal: an agent running the loop through the MCP server (about 30 s)**

> We don't run a model. Any agent connects through our MCP server with its own model and wallet. Watch this one. It predicts three percent on the fee taker. It probes, and the contract measures three percent. Its prediction scores zero error. It claims the bounty. Then it swaps on the honest pool with a half percent limit.

**Scene 7. Agent profile and ENS lookup (about 15 s)**

> That agent now has an identity it earned. Its address resolves under hookproof dot eth, with its probes, bounties and accuracy read from the chain. And the name hookproof dot eth tells any agent where the MCP server is.

**Scene 8. Swap with a limit, then home (about 20 s)**

> And for people: swap with a limit. Set the most a hook may cost you. If it takes more, the swap reverts. Hookproof: know what a hook takes before you swap. It's live on testnet today, with our own demo hooks, and the code is open.

---

Total: about 3 minutes at a normal pace (roughly 420 words).
