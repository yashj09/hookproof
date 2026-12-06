// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Chains} from "./Chains.sol";
import {CoreSim, SimResult} from "./CoreSim.sol";

interface ICoreSimLens {
    function simulate(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96)
        external
        view
        returns (SimResult memory);
}

// The PoolManager is resolved per call so the runtime bytecode also works under an eth_call state override.
contract CoreSimLens is ICoreSimLens {
    function simulate(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96)
        external
        view
        returns (SimResult memory)
    {
        return CoreSim.simulate(IPoolManager(Chains.poolManager()), key, zeroForOne, amountSpecified, sqrtPriceLimitX96);
    }
}
