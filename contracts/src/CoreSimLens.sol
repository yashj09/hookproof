// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {CoreSim, SimResult} from "./CoreSim.sol";

interface ICoreSimLens {
    function simulate(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96)
        external
        view
        returns (SimResult memory);
}

contract CoreSimLens is ICoreSimLens {
    IPoolManager internal constant POOL_MANAGER = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);

    function simulate(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96)
        external
        view
        returns (SimResult memory)
    {
        return CoreSim.simulate(POOL_MANAGER, key, zeroForOne, amountSpecified, sqrtPriceLimitX96);
    }
}
