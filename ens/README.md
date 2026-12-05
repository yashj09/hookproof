# Hookproof ENS

`HookproofResolver` serves `<0x-address>.hookproof.eth` and `prober.hookproof.eth` on Sepolia through ENSIP-10 and EIP-3668. Install it once on `hookproof.eth`. The hook and prober names inherit it through wildcard resolution.

## Sepolia ENSv2

These addresses come from the ENS deployment table. `cast code` against `https://ethereum-sepolia-rpc.publicnode.com` at Sepolia block 12,276,688 returned the following bytecode sizes. [ENS deployments](https://docs.ens.domains/learn/deployments/) · [ENSv2 overview](https://docs.ens.domains/ensv2/overview/)

| Contract | Address | Bytecode bytes |
| --- | --- | ---: |
| ETHRegistrar | `0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3` | 8,037 |
| ETHRegistry | `0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4` | 16,000 |
| MockUSDC | `0x240b0316df57887dbbe58b586508b19e633a14aa` | 4,309 |
| UniversalResolverV2 | `0x24e1d8e068620b647ca097f961a61055f4f42d72` | 18,792 |
| Universal Resolver proxy used by viem | `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` | 2,491 |

1. Deploy `HookproofResolver` with the public gateway signer address and gateway URL. To rotate either, deploy a resolver with the new configuration and update the registry.
2. Check `ETHRegistrar.isAvailable("hookproof")`. Build the commitment from the label, owner, private random **commitment salt**, zero subregistry, resolver address, duration and zero referrer. Submit it with `ETHRegistrar.commit(bytes32)`. Keep the salt confidential until reveal.
3. Wait at least `MIN_COMMITMENT_AGE` before revealing and stay within `MAX_COMMITMENT_AGE`. At the checked block those were 60 and 86,400 seconds. Quote the fee with `getRegisterPrice`, mint the MockUSDC shortfall and approve the registrar for base plus premium. Call `register` with the same committed values and MockUSDC as the payment token. At block 12,276,688, the label was available and a year quoted 8.000021 MockUSDC.
4. The reveal can set the resolver directly. To set or replace it afterward, get the current token ID with `ETHRegistry.getTokenId(uint256(keccak256("hookproof")))` and call `ETHRegistry.setResolver(tokenId, resolver)` from an account with `ROLE_SET_RESOLVER`. The registration grants that role to the owner. Read back `ETHRegistry.getResolver("hookproof")`. [ETH Registrar](https://docs.ens.domains/ensv2/eth-registrar/) · [Permissioned Registry](https://docs.ens.domains/ensv2/permissioned-registry/)

## Gateway

Mount `handleCcipRequest` from `gateway/handler.ts` in a server-side route. With a bare URL such as `https://your-host/api/ccip`, pass the EIP-3668 POST JSON `{ sender, data }` to the handler. With `https://your-host/api/ccip/{sender}/{data}`, pass the GET path parameters instead. Return the handler's status and JSON body. Use Node.js and install the dependencies from `gateway/package.json`.

| Environment variable | Value |
| --- | --- |
| `PROBE_VERIFIER_ADDRESS` | Deployed Base ProbeVerifier registry |
| `GATEWAY_SIGNER_PRIVATE_KEY` | Server-only signing credential matching the resolver's public `signer()` |
| `HOOKPROOF_WEB_URL` | Absolute app URL used by the prober and the `/hook/<address>` verdict pages |
| `BASE_RPC_URL` | Base archive RPC from the repo-root environment. Defaults to `https://base-rpc.publicnode.com` when unset |

The resolver trusts the gateway signer. It verifies the signer, the expiry, and binding to the resolver address, original request and full result. The gateway returns ABI-encoded `(bytes result, uint64 expires, bytes signature)`, where `result` contains `(bytes record, uint64 baseBlock, address registry)`. A zero block identifies a static or absent record that required no Base read. The `hookproof.verdict` JSON also exposes the registry and Base block directly. To verify a verdict, query ProbeVerifier at that block and check the matching `Probed` event by hook, pool ID and probe ID. Use the stored verdict history if multiple probes for the hook landed in the same block.

| Name | Records |
| --- | --- |
| `<0x-address>.hookproof.eth` | `hookproof.verdict` JSON, `hookproof.takeBps`, `hookproof.flags`, `hookproof.probeTx`, `hookproof.baseBlock`, `url`, `addr` |
| `prober.hookproof.eth` | ENSIP-26 `agent-context`, `agent-endpoint[web]`, and `url` |

The gateway derives `hookproof.probeTx` from the matching `Probed` log. It leaves the record empty if there is no unique matching log. A valid hook without probes returns a `"no probe yet"` status in the JSON summary and empty probe fields. Its `addr` and `url` come directly from the name. Unknown labels or keys return empty records. [ENSIP-26](https://docs.ens.domains/ensip/26/) · [ENS reference signature format](https://github.com/ensdomains/ccip-tools/blob/master/contracts/SignatureVerifier.sol)

## Run from `ens/`

After cloning, initialize the dependency from the repository root with `git submodule update --init ens/lib/forge-std`. Run the following from `ens/`.

```sh
forge test
forge script script/Rehearse.s.sol:Rehearse \
  --fork-url "${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}" \
  --fork-block-number 12276688
pnpm --dir gateway install --frozen-lockfile
pnpm --dir gateway check
pnpm --dir gateway test
```

`Rehearse` deploys, commits, advances the fork clock, registers with MockUSDC, and sets the resolver. The gateway test starts two loopback Anvil processes on temporary ports. It uses the pinned Sepolia fork and a Base-chain-ID stub. It registers the parent on the fork if available, impersonates the name owner, and resolves through viem's default Sepolia Universal Resolver and an HTTP gateway. The tests use public signature fixtures and assume no wallet credentials.

The release scripts accept their arguments with Foundry's `--sig` flag. Dry-run each with a Sepolia fork URL and omit `--broadcast`. Commit and reveal must use the same commitment parameters, and reveal needs a fork state where the commitment is old enough. The rehearsal exercises the sequence in one local simulation.

| Script in `script/ENSv2.s.sol` | Signature and arguments |
| --- | --- |
| `DeployResolver` | `run(address,address,string)` with deployer, signer address, gateway URL |
| `RegisterHookproof` | `commitment(address,bytes32,address,uint64)` with owner, salt, resolver, duration |
| `RegisterHookproof` | `commit(address,bytes32)` with payer, commitment |
| `RegisterHookproof` | `reveal(address,address,bytes32,address,uint64)` with payer, owner, salt, resolver, duration |
| `SetHookproofResolver` | `run(address,address)` with resolver-role holder, resolver |
