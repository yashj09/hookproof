# Hookproof MCP

Give an existing MCP client access to the Hookproof demo. Hookproof provides tools and on-chain data for the client's own model.

## Connect

Connect over hosted Streamable HTTP to use read tools and unsigned transactions.

```sh
claude mcp add --transport http hookproof https://hookproof-three.vercel.app/api/mcp
```

Local stdio, with transactions signed by your funded Base Sepolia test wallet. Set `HOOKPROOF_PRIVATE_KEY` in your shell first and run from the repo root.

```sh
pnpm --dir mcp install
claude mcp add --transport stdio -e HOOKPROOF_PRIVATE_KEY="$HOOKPROOF_PRIVATE_KEY" hookproof -- node "$PWD/mcp/bin.mjs"
```

For read and unsigned-build tools, leave `HOOKPROOF_PRIVATE_KEY` unset and omit the `-e` option. Start the server directly with `pnpm --dir mcp start`. The `hookproof-mcp` package bin runs the same stdio server.

Use `BASE_SEPOLIA_RPC_URL` to override `https://sepolia.base.org` and `SEPOLIA_RPC_URL` for Ethereum Sepolia ENS. The server reads the Base Sepolia deployment manifest at runtime, with `PROBE_BOUNTY_ADDRESS` and `PREDICTION_BOOK_ADDRESS` overrides for those contracts.

## Tools

| Tool | Returns |
| --- | --- |
| `list_pools` | Demo pools and their live verdicts. Set `network: "base-mainnet"` for ranked historical simulations bundled with the web app. |
| `quote_hook_cost` | Same-block V4Quoter output versus a hookless CoreSimLens simulation, in token units, bps, and percent. |
| `get_verdict` | Latest measured verdict, refused paths, execution path, and explorer links. |
| `get_agent_record`, `list_agents` | On-chain track records and derived ENS names. |
| `list_bounties` | Open bounties with pool IDs and reward. Follow `nextOffset` to continue scanning. |
| `resolve_hook_ens` | Ethereum Sepolia ENS text records via CCIP-Read. |

Each action accepts a `build_*` prefix for an unsigned transaction or a `send_*` prefix for a signed transaction and decoded receipt. Send tools only appear in stdio when a signer is configured.

| Action suffix | Purpose |
| --- | --- |
| `mint_test_tokens` | Mint hpUSD (6 decimals) or hpTKN (18 decimals). |
| `commit_prediction` | Commit a cost guess for a pool and direction. |
| `probe` | Run a demo swap and record an on-chain verdict. |
| `score_prediction` | Score the prober's earlier prediction against a verdict. |
| `claim_bounty` | Claim an open bounty with a later verdict for the posted pool. |
| `post_bounty` | Fund a bounty with test ETH. |
| `checked_swap` | Swap with `maxCostBps` and optional `minOut`. Review the ENS and verifier warnings before acknowledging flagged historical verdicts. Contract checks still execute. |

Transaction `gas`, `value`, and raw amounts are decimal strings. Build tools return approvals in `approvals` when needed. Submit those before the main transaction. Pass `from` to check the wallet's existing allowance. Send tools handle prerequisites and wait for their receipts.

## Worked loop

1. Call `list_pools` and `list_bounties`. Pick an open bounty for `feeTaker` and read its `sourceUrl`, `get_verdict`, and `quote_hook_cost`.
2. Call `send_mint_test_tokens` with `{"token":"hpUSD","amount":"10000000"}` to mint 10 hpUSD.
3. Call `send_commit_prediction` with the fee-taker `poolId`, `zeroForOne: true`, and `predictedBps: 300`. Wait for the commit to land.
4. Call `send_probe` with `{"pool":"feeTaker","zeroForOne":true,"amountIn":"1000000"}`. Save the result's `hook` and `verdictIndex`.
5. Call `send_score_prediction` with the hook and verdict index, then `send_claim_bounty` with the same fields and the bounty ID. The claim pays the prober.
6. Call `send_checked_swap` with `{"pool":"honest","zeroForOne":true,"amountIn":"1000000","maxCostBps":50}`, then call `get_agent_record` for your wallet.

The demo hooks and transactions are on Base Sepolia. The mainnet list reports historical read-only simulations. A quoter can see different behavior than an executing path. A historical verdict measures one probe, so verify current bounds before submitting a swap.

## Local checks and prebuilt deployment

Install the sibling packages before building the Next app. The existing CCIP route uses `ens/gateway` and the MCP route uses both packages. Use a clean build workspace without local environment files. Existing web routes can include a repo-root `.env` in their Next.js file traces. Run the following commands from the repo root, then use the project's Vercel prebuilt deployment workflow.

```sh
pnpm --dir mcp install --frozen-lockfile
pnpm --dir ens/gateway install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir mcp check
pnpm --dir web build
pnpm --dir web start
```

For a local fork with the deployed contracts and an open fee-taker bounty, start Anvil with `anvil --quiet --fork-url https://base-sepolia-rpc.publicnode.com --chain-id 84532 --disable-min-priority-fee --gas-price 1000000`, then run `pnpm --dir mcp test:loop --anvil`. The loop uses an unlocked Anvil account only for funding. Fork transaction hashes are local to Anvil.

For the live test, export a funded `HOOKPROOF_TEST_FUNDER_KEY` in the environment and make sure the fee-taker pool has an open bounty. The loop funds a fresh wallet with 0.002 Base Sepolia ETH and uses MCP for the remaining steps.

```sh
BASE_SEPOLIA_RPC_URL=https://sepolia.base.org pnpm --dir mcp test:loop --live
```
