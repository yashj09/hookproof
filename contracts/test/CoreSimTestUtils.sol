// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {SimResult} from "../src/CoreSim.sol";

contract TestToken is ERC20 {
    constructor() ERC20("CoreSim Test Token", "CST", 18) {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract SwapLocker is IUnlockCallback {
    bytes32 private constant SWAP_OBSERVED = keccak256("CoreSim swap observation");
    IPoolManager private immutable manager;

    error ExpectedSwapRevert();
    error UnauthorizedCallback();

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    receive() external payable {}

    function observeSwap(PoolKey memory key, SwapParams memory params)
        external
        returns (BalanceDelta delta, uint160 sqrtPriceAfter, int24 tickAfter)
    {
        try manager.unlock(abi.encode(true, abi.encode(key, params))) returns (bytes memory) {
            revert ExpectedSwapRevert();
        } catch (bytes memory reason) {
            bytes32 marker;
            assembly ("memory-safe") {
                marker := mload(add(reason, 32))
            }
            if (reason.length != 128 || marker != SWAP_OBSERVED) {
                assembly ("memory-safe") {
                    revert(add(reason, 32), mload(reason))
                }
            }
            (, delta, sqrtPriceAfter, tickAfter) = abi.decode(reason, (bytes32, BalanceDelta, uint160, int24));
        }
    }

    function addPositions(PoolKey memory key, ModifyLiquidityParams[] memory positions) external {
        manager.unlock(abi.encode(false, abi.encode(key, positions)));
    }

    function unlockCallback(bytes calldata payload) external returns (bytes memory) {
        if (msg.sender != address(manager)) revert UnauthorizedCallback();
        (bool swapping, bytes memory data) = abi.decode(payload, (bool, bytes));
        if (swapping) {
            (PoolKey memory swapKey, SwapParams memory params) = abi.decode(data, (PoolKey, SwapParams));
            BalanceDelta delta = manager.swap(swapKey, params, "");
            (uint160 price, int24 tick,,) = StateLibrary.getSlot0(manager, swapKey.toId());
            // Revert inside unlock so each swap starts from the same state and needs no token funding.
            bytes memory observation = abi.encode(SWAP_OBSERVED, delta, price, tick);
            assembly ("memory-safe") {
                revert(add(observation, 32), mload(observation))
            }
        }

        (PoolKey memory key, ModifyLiquidityParams[] memory positions) =
            abi.decode(data, (PoolKey, ModifyLiquidityParams[]));
        BalanceDelta total = BalanceDeltaLibrary.ZERO_DELTA;
        for (uint256 i; i < positions.length; ++i) {
            (BalanceDelta delta,) = manager.modifyLiquidity(key, positions[i], "");
            total = total + delta;
        }
        _settle(key.currency0, total.amount0());
        _settle(key.currency1, total.amount1());
        return "";
    }

    function _settle(Currency token, int128 delta) private {
        if (delta == 0) return;
        manager.sync(token);
        uint256 amount = uint256(-int256(delta));
        if (token.isAddressZero()) {
            manager.settle{value: amount}();
        } else {
            TestToken(Currency.unwrap(token)).mint(address(manager), amount);
            manager.settle();
        }
    }
}

abstract contract CoreSimTestUtils is Test {
    function assertSwap(SwapLocker locker, PoolKey memory key, SwapParams memory params, SimResult memory simulated)
        internal
    {
        (BalanceDelta actual, uint160 sqrtPriceAfter, int24 tickAfter) = locker.observeSwap(key, params);
        assertEq(simulated.amount0, actual.amount0(), "amount0 equals PoolManager.swap");
        assertEq(simulated.amount1, actual.amount1(), "amount1 equals PoolManager.swap");
        assertEq(simulated.sqrtPriceX96After, sqrtPriceAfter, "sqrt price equals post-swap slot0");
        assertEq(simulated.tickAfter, tickAfter, "tick equals post-swap slot0");
    }
}
