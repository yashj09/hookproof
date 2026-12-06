// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {Chains} from "../Chains.sol";

// Demo hooks for the testnet pools. Each implements only the callback its address bits enable.
abstract contract DemoHook {
    IPoolManager internal immutable manager = IPoolManager(Chains.poolManager());
    address internal immutable router = Chains.universalRouter();
    address internal immutable quoter = Chains.quoter();

    error OnlyPoolManager();
    error Refused();

    modifier onlyPoolManager() {
        if (msg.sender != address(manager)) revert OnlyPoolManager();
        _;
    }

    // Takes `bps` of the swap output for this hook and reports it as the afterSwap return delta.
    function _takeOutput(PoolKey calldata key, SwapParams calldata params, BalanceDelta delta, uint256 bps)
        internal
        returns (int128 fee)
    {
        int128 output = params.zeroForOne ? delta.amount1() : delta.amount0();
        // Rounded up so the measured take never floors to one bps under the configured rate.
        fee = int128((int256(output) * int256(bps) + 9_999) / 10_000);
        if (fee > 0) manager.take(params.zeroForOne ? key.currency1 : key.currency0, address(this), uint128(fee));
    }
}

// Permissions: afterSwap.
contract HonestHook is DemoHook {
    function afterSwap(address, PoolKey calldata, SwapParams calldata, BalanceDelta, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4, int128)
    {
        return (IHooks.afterSwap.selector, 0);
    }
}

// Permissions: afterSwap, afterSwapReturnDelta.
contract FeeTakerHook is DemoHook {
    uint256 public constant TAKE_BPS = 300;

    function afterSwap(address, PoolKey calldata key, SwapParams calldata params, BalanceDelta delta, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4, int128)
    {
        return (IHooks.afterSwap.selector, _takeOutput(key, params, delta, TAKE_BPS));
    }
}

// Permissions: beforeSwap.
contract RouterOnlyHook is DemoHook {
    function beforeSwap(address sender, PoolKey calldata, SwapParams calldata, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (sender != router) revert Refused();
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }
}

// Permissions: afterSwap, afterSwapReturnDelta.
contract SenderDiscriminatorHook is DemoHook {
    uint256 public constant TAKE_BPS = 200;

    function afterSwap(
        address sender,
        PoolKey calldata key,
        SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata
    ) external onlyPoolManager returns (bytes4, int128) {
        if (sender == router || sender == quoter) return (IHooks.afterSwap.selector, 0);
        return (IHooks.afterSwap.selector, _takeOutput(key, params, delta, TAKE_BPS));
    }
}
