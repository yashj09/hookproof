# Deploy runbook (Sun 6 Dec)

Order matters: the ENS resolver stores the gateway URL immutably, so the web app (which hosts the gateway) must be live before the resolver is deployed.

## 0. Inputs from the builder

- `PROBER_PRIVATE_KEY`: a fresh Base key, funded with ~0.02 ETH and ~$50 USDC on Base. Used to deploy and to probe.
- A Sepolia key with Sepolia ETH (can be the same key). MockUSDC is minted by the script.
- `vercel login` on this machine (or another host).
- Go-ahead for the Base deploy.

Keys go into the gitignored repo-root `.env` through the secret prompt, never into chat or files that are committed.

## 1. Base mainnet contracts (~5 min)

```sh
cd contracts
forge script script/Deploy.s.sol:Deploy --rpc-url ${BASE_RPC_URL:-https://mainnet.base.org} --private-key $PROBER_PRIVATE_KEY --broadcast \
  --verify --verifier sourcify
```

- Record the four addresses in `deployments/base.json` and the README.
- Check each with `cast code` and that `CheckedSwap.verifier()` and `HookBond` wiring point at ProbeVerifier.

## 2. Live probes (~30 min, cap $50)

```sh
cd agent
PROBE_VERIFIER_ADDRESS=<ProbeVerifier> pnpm agent --live --count 25 --budget-usd 50 --max-usd 3
```

Named first: USDC→NARA (fork measured 4.62% below the hookless re-run) and USDC→GROW (router-only, realPath 1 on the fork). Then the agent's ranked queue. After the run: `pnpm feed`, copy the feed into `web/` (`pnpm --dir ../web sync-feed`), commit.

## 3. Web on Vercel (~15 min)

Root `web/`. Server env: `BASE_RPC_URL` (optional), `PROBE_VERIFIER_ADDRESS`, `GATEWAY_SIGNER_PRIVATE_KEY` (from `.env`), `HOOKPROOF_WEB_URL`. Public env: `NEXT_PUBLIC_CHECKED_SWAP_ADDRESS`. The `ens/gateway` import sits outside `web/`, so set Vercel's "Include files outside the root directory" (or build from the repo root with `web` as the project directory). Check `/`, `/hooks`, `/hook/<hook>`, `/wallet/<address>`, `/swap`, and `GET /api/ccip/...` from a clean browser.

## 4. Sepolia ENS (~15 min, includes the 60 s commit wait)

1. Deploy `HookproofResolver(signer = 0x769EE63Ad66764e1017D61B499e401b5d78FB7c3, url = https://<vercel-host>/api/ccip/{sender}/{data}.json)`.
2. Commit, wait ≥ 60 s, reveal `hookproof` with the resolver set (scripts in `ens/script/`, see `ens/README.md`).
3. Verify from a clean client: `getEnsText('<hook>.hookproof.eth', 'hookproof.takeBps')` for a probed hook, and `getEnsText('prober.hookproof.eth', 'agent-endpoint[web]')`.

## 5. Before submitting

- README: live demo URL, contract addresses, probe tx links.
- Run the ETHGlobal Judge skill over the repo (onchain reality, built-at-event, sponsor depth).
- Builder: Uniswap feedback form (links `FEEDBACK.md`), video, ETHGlobal form (Uniswap + ENS), by 20:30 IST. Tag `ethglobal-final`.
