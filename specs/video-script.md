# Demo video script (target 3:15, your own voice)

Record the screen at 1440 px wide. Open every tab before recording. Speak the lines in your own words; the bracketed parts are what is on screen.

| Time | On screen | Say |
|---|---|---|
| 0:00–0:20 | Home page, top | "Uniswap v4 hooks can change what a swap pays. Half of all swaps into hooked pools on Base come through UniversalRouter, for people who never read the hook's code. Hookproof is an agent that measures what those hooks actually do, on-chain." |
| 0:20–0:45 | Scroll to "What we found on Base" | "We scanned 30 days of Base. 29,406 hooked pools get routed swaps. In the top 40, nine only accept UniversalRouter. Uniswap's own quoter can't even quote them. And three return more than one percent less than the pool itself would give, up to 4.6 percent." |
| 0:45–1:15 | `/hooks?filter=takes`, then click USDC / NARA | "How do we know? CoreSim. It re-runs v4-core's swap math on the pool's state, with the hook removed. It matches real PoolManager swaps exactly, on 288 Base swaps and 10,000 fuzz runs. Here, every sender gets 4.62 percent less than the hookless re-run." |
| 1:15–1:55 | Basescan: a live ProbeVerifier probe tx and its Probed event (after the mainnet run) | "The agent ranks hooks, reads each hook's source, and predicts the take. Then it spends a dollar or two to check. One transaction: the hookless output, the quoter, the swap through UniversalRouter and from a fresh address on identical state, then a real swap. The verdict is stored on Base, and nobody can edit it." |
| 1:55–2:20 | The ELEVATE hook page: fresh path refused, router path completed, realPath router | "For router-only hooks, the fresh address is refused, so the real swap falls back to UniversalRouter. That's recorded too. These hooks decide who can swap, but take nothing from a swap they allow." |
| 2:20–2:45 | `/swap` with the NARA pool, max take 50 bps, then 500 bps | "And you can protect yourself. CheckedSwap swaps and reverts if you receive more than your limit below the hookless re-run. With 50 basis points it refuses this pool. With 500 it goes through." |
| 2:45–3:05 | `/wallet/<address>` with a scored row | "You can also check your own past swaps. This compares what you actually received with the hookless re-run of the block before." |
| 3:05–3:15 | Sepolia ENS app or terminal: `getEnsText('<hook>.hookproof.eth', 'hookproof.takeBps')` | "Every hook's latest verdict resolves as its address dot hookproof dot eth. Hookproof: know what a hook takes before you swap." |

Do not say "malicious" or "scam". Say "returns less than an exact hookless re-run". Have the probe tx and ENS lookup ready before recording.
