// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {Chains} from "../Chains.sol";
import {DemoToken} from "./DemoToken.sol";

// Initialises a pool of two DemoTokens and seeds it by minting whatever the position owes.
contract DemoLiquidity is IUnlockCallback {
    IPoolManager private immutable manager = IPoolManager(Chains.poolManager());

    error OnlyPoolManager();

    function seed(PoolKey calldata key, uint160 sqrtPriceX96, ModifyLiquidityParams calldata position) external {
        manager.initialize(key, sqrtPriceX96);
        manager.unlock(abi.encode(key, position));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(manager)) revert OnlyPoolManager();
        (PoolKey memory key, ModifyLiquidityParams memory position) = abi.decode(data, (PoolKey, ModifyLiquidityParams));
        (BalanceDelta delta,) = manager.modifyLiquidity(key, position, "");
        _settle(key.currency0, delta.amount0());
        _settle(key.currency1, delta.amount1());
        return "";
    }

    function _settle(Currency currency, int128 delta) private {
        if (delta >= 0) return;
        manager.sync(currency);
        DemoToken(Currency.unwrap(currency)).mint(address(manager), uint256(-int256(delta)));
        manager.settle();
    }
}
