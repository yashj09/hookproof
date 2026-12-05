# Lane D: ENS on Sepolia ENSv2 (wildcard resolver + CCIP-Read gateway)

Folder: `ens/` (a Foundry project for the resolver plus `ens/gateway/`, a TypeScript module with no framework). Do not touch `web/`; the orchestrator will mount your gateway as a Next.js route (`web/app/api/ccip/[sender]/[data]/route.ts` or the POST form) by importing `ens/gateway/handler.ts`. Expose `handleCcipRequest({ sender, data }): Promise<{ status: number; body: { data: Hex } }>`.

Read specs/lane-common.md, specs/hookproof-v2.md and specs/interfaces.md first.

## What it must do

- `hookproof.eth` lives on **Sepolia, ENSv2** (the user chose Sepolia). Verify from the ENS docs (https://docs.ens.domains/learn/deployments, the Sepolia ENSv2 section; https://docs.ens.domains/ensv2/overview) how a 2LD is registered on ENSv2 Sepolia (ETHRegistrar commit-reveal, paid in MockUSDC) and how its resolver is set. Write that down in `ens/README.md` with the exact contract addresses you read from the docs and checked with `cast code` on Sepolia (public RPC `https://ethereum-sepolia-rpc.publicnode.com`).
- **`HookproofResolver.sol`** implements ENSIP-10 `resolve(bytes name, bytes data)` and supports wildcard names:
  - `<hook-address-hex>.hookproof.eth` answers `text(node, key)` for keys `hookproof.verdict` (JSON summary), `hookproof.takeBps`, `hookproof.flags`, `hookproof.probeTx`, `hookproof.baseBlock`, `url` (the web verdict page), and `addr(node)` returning the hook address.
  - `prober.hookproof.eth` answers ENSIP-26 keys `agent-context` and `agent-endpoint[web]`, plus `url`.
  - Answers come through **EIP-3668** `OffchainLookup` to the gateway URL. The callback verifies a signature from a configured signer over (request, result, expiry, resolver address), in the same style as ENS's OffchainResolver `SignatureVerifier`. The signer address is public, and the README says plainly that this is a trusted gateway signer, with the Base block and registry address included in every answer so anyone can check it against Base.
- **Gateway** (`ens/gateway/`): decode the CCIP-Read request, DNS-decode the name, parse the label, read the latest verdict for the hook from the `ProbeVerifier` on Base (`latest(hook)`, `verdictCount(hook)`; the address comes from env `PROBE_VERIFIER_ADDRESS`; lane B2 is building it now, so use its interface from specs/interfaces.md and test against a local anvil deployment or a stub), build the record value, and sign it with `GATEWAY_SIGNER_PRIVATE_KEY` from env. Handle unknown hooks ("no probe yet"), malformed labels and unsupported record types with correct empty results, not errors.
- **Scripts** (`ens/script/`): deploy the resolver to Sepolia, register `hookproof.eth` on ENSv2 Sepolia, set the resolver, all reading keys from flags at run time. Do NOT run anything that sends a Sepolia transaction; dry-run with `--fork-url` against Sepolia and paste the output.

## Tests

- Foundry: resolver returns `OffchainLookup` with the right fields; the callback accepts a valid signature, rejects a wrong signer, an expired response and a response for a different request.
- TypeScript: an end-to-end test that runs the gateway handler against a stub ProbeVerifier on anvil and resolves `<hook>.hookproof.eth` text records through viem's `getEnsText` against an anvil fork of Sepolia where your resolver is deployed and set (use `anvil --fork-url` and impersonation for the name owner setup in the fork only).

Prove it with real output. `forge test` and the TS test must pass.
