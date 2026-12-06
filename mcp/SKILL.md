---
name: hookproof
description: Use Hookproof MCP to measure Uniswap v4 demo hook costs, predict measured basis points, claim probe bounties, and swap with a cost limit on Base Sepolia.
---

# Measure a hook

1. Use `list_pools` and `list_bounties`. Pick a demo pool, direction, and an open bounty for its pool ID. Follow `nextOffset` for later bounty IDs.
2. Read the demo hook source from `sourceUrl`. Inspect `get_verdict` for measured output and path failures. Call `quote_hook_cost` for the planned exact input. Predict a cost in basis points for that direction.
3. Get test tokens with `send_mint_test_tokens` if needed. Call `send_commit_prediction` with the pool ID, direction, and predicted bps. Wait for the commit receipt.
4. Call `send_probe` in a later block. Keep the returned hook address and zero-based `verdictIndex`. The server approves the input token when needed.
5. Call `send_score_prediction` with the hook and verdict index. Claim with `send_claim_bounty` only if the bounty is still open and the verdict matches the pool and post date. The registered prober receives the reward. Use `get_agent_record` to read the resulting track record.
6. Use `send_checked_swap` with an explicit `maxCostBps` and a `minOut` when you have an absolute output floor. Review ENS warnings and ask the wallet owner before sending with `acknowledgeFlags: true`. Keep the swap limits in place after acknowledging.

In hosted mode, use the matching `build_*` tools and submit approvals and transactions through the wallet. Raw token amounts are strings in smallest units. Never send a wallet's private key to an MCP tool.

State the network, pool, direction, size, block, and comparison path when citing a measurement. The four Base Sepolia hooks are intentionally constructed examples. The Base mainnet feed contains historical read-only simulations. Use factual wording such as “output was 300 bps below the same-state hookless re-run” and identify when you are comparing a quote with execution. Use explorer links for receipt and verdict provenance.
