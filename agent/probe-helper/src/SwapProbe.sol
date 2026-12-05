// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey calldata key, SwapParams calldata params, bytes calldata hookData) external returns (int256);
}

/// Measures what PoolManager.swap would return to this contract's address, then reverts.
/// Only ever run through eth_call with its runtime code overridden onto the address under test.
/// It has no storage and no immutables, so the same runtime code works at any address.
contract SwapProbe {
    IPoolManager private constant MANAGER = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);

    /// amount0 and amount1 are the swapper's BalanceDelta: negative is owed to the pool, positive is owed to the swapper.
    error Measured(int128 amount0, int128 amount1);

    function probe(PoolKey calldata key, SwapParams calldata params, bytes calldata hookData) external {
        assembly ("memory-safe") {
            tstore(0, caller())
        }
        MANAGER.unlock(abi.encode(key, params, hookData));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(MANAGER));
        (PoolKey memory key, SwapParams memory params, bytes memory hookData) =
            abi.decode(data, (PoolKey, SwapParams, bytes));
        int256 delta = MANAGER.swap(key, params, hookData);
        // The revert happens before any settle or take, so no token moves and the swap is undone.
        revert Measured(int128(delta >> 128), int128(delta));
    }

    /// Routers expose the end user this way and some hooks read it from the PoolManager sender.
    function msgSender() external view returns (address user) {
        assembly ("memory-safe") {
            user := tload(0)
        }
    }
}
