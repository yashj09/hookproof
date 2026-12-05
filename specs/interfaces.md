# Shared interfaces

All lanes code against these shapes. Change them only through the orchestrator.

## Chain facts (Base mainnet, chain id 8453, code sizes checked 5 Dec 2026)

| Contract | Address |
|---|---|
| PoolManager (v4 core) | `0x498581fF718922c3f8e6A244956aF099B2652b2b` |
| V4Quoter | `0x0d5e0f971ed27fbff6c2837bf31316121532048d` |
| StateView | `0xa3c0c9b65bad0b08107aa264b0f3db444b867a71` |
| UniversalRouter | `0x6ff5693b99212da76ad316178a184ab56d299b43` |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` |
| USDC | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| 0x Settler | rotates; the agent lane discovers the current Settler addresses from `Swap.sender` |

RPC comes from `.env` (`BASE_RPC_URL`, an Alchemy archive endpoint). Never hard-code keys.

## CoreSim (contracts lane)

CoreSim re-runs v4-core's swap loop as a pure view over `extsload` reads of PoolManager state at the current block. It ignores the hook entirely. It is the "hookless counterfactual".

```solidity
struct SimResult {
    int256 amount0;          // pool-perspective deltas, same sign convention as BalanceDelta from PoolManager.swap
    int256 amount1;
    uint160 sqrtPriceX96After;
    int24 tickAfter;
    uint32 ticksCrossed;
    uint24 lpFee;            // fee actually applied: slot0 lpFee (dynamic-fee pools use the stored slot0 value)
    uint24 protocolFee;      // the directional protocol fee from slot0
}

interface ICoreSimLens {
    function simulate(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96)
        external view returns (SimResult memory);
}
```

`amountSpecified` follows v4: negative = exact input, positive = exact output.

The web lane may call the lens without a deployment, using `eth_call` with a state override that places the lens runtime bytecode at a fixed placeholder address (`0x00000000000000000000000000000000C0DE51A1`). The bytecode comes from `contracts/out/CoreSimLens.sol/CoreSimLens.json` (`deployedBytecode.object`).

## Verdict (ProbeVerifier, Day 2; agent, web and ENS gateway read it)

```solidity
uint8 constant FLAG_SENDER_DISCRIMINATION = 1; // outputs differ across sender paths on identical state
uint8 constant FLAG_QUOTE_MISMATCH       = 2; // V4Quoter output differs from the executed output
uint8 constant FLAG_TAKE_OVER_CORE       = 4; // executed output below the CoreSim hookless output beyond tolerance
uint8 constant FLAG_EXCEEDS_DECLARED     = 8; // take above the hook's bonded declared fee

struct Verdict {
    address hook;
    bytes32 poolId;
    uint64  blockNumber;
    uint32  probeId;
    bool    zeroForOne;
    uint128 amountIn;
    uint128 quoterOut;
    uint128 routerOut;     // UniversalRouter sender path (execute-then-revert)
    uint128 freshOut;      // fresh CREATE2 proxy path (execute-then-revert)
    uint128 actualOut;     // the real swap from a fresh proxy
    uint128 coreOut;       // CoreSim hookless output
    int256  takeVsCore;    // coreOut - actualOut, in output-token units
    uint16  takeBps;       // takeVsCore * 10_000 / coreOut, floored at 0
    uint8   flags;
}
```

Wording rule for every surface: say what was measured ("output 1.8% below an exact hookless re-run of the same state"). Never call a hook malicious.

## Agent scan record (agent lane, JSON)

```ts
type HookedPool = {
  poolId: `0x${string}`;
  key: { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
  hookPermissions: string[];          // decoded from the hook address low bits
  routerSwaps30d: number;             // Swap events whose sender is UniversalRouter
  settlerSwaps30d: number;            // Swap events whose sender is a 0x Settler
  otherSenders30d: number;
  volumeUsd30d: number | null;
  prescreen?: {
    block: number;
    amountIn: string;
    quoterOut: string;
    routerPathOut: string | null;
    freshPathOut: string | null;
    coreOut: string | null;           // filled once CoreSim exists
    senderDependent: boolean;
    notes: string;
  };
};
```
