// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {CoreSim, SimResult} from "./CoreSim.sol";

struct SwapRequest {
    PoolKey key;
    bool zeroForOne;
    uint128 amountIn;
    bytes hookData;
}

library ProbeSwap {
    using SafeCast for uint256;
    using SafeTransferLib for ERC20;

    error InvalidAmountIn();
    error WrongNativeValue();

    function input(SwapRequest memory request) internal pure returns (Currency) {
        return request.zeroForOne ? request.key.currency0 : request.key.currency1;
    }

    function output(SwapRequest memory request) internal pure returns (Currency) {
        return request.zeroForOne ? request.key.currency1 : request.key.currency0;
    }

    function params(SwapRequest memory request) internal pure returns (SwapParams memory) {
        uint160 limit = request.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        return SwapParams(request.zeroForOne, -int256(uint256(request.amountIn)), limit);
    }

    function coreOut(SwapRequest memory request, IPoolManager manager) internal view returns (uint128) {
        SwapParams memory swapParams = params(request);
        SimResult memory result = CoreSim.simulate(
            manager, request.key, request.zeroForOne, swapParams.amountSpecified, swapParams.sqrtPriceLimitX96
        );
        return uint256(request.zeroForOne ? result.amount1 : result.amount0).toUint128();
    }

    function fund(SwapRequest memory request, address recipient) internal {
        fundFrom(request, msg.sender, recipient);
    }

    function fundFrom(SwapRequest memory request, address payer, address recipient) internal {
        uint128 amount = request.amountIn;
        if (amount == 0 || amount > uint128(type(int128).max)) revert InvalidAmountIn();
        Currency currency = input(request);
        if (currency.isAddressZero()) {
            if (msg.value != amount) revert WrongNativeValue();
            return;
        }

        if (msg.value != 0) revert WrongNativeValue();
        uint256 beforeBalance = currency.balanceOf(recipient);
        ERC20(Currency.unwrap(currency)).safeTransferFrom(payer, recipient, amount);
        if (currency.balanceOf(recipient) != beforeBalance + amount) revert InvalidAmountIn();
    }
}

abstract contract TransientLock {
    bytes32 private constant LOCK_SLOT = keccak256("hookproof.transient.lock");

    error ReentrantCall();

    modifier nonReentrant() {
        bytes32 slot = LOCK_SLOT;
        bool entered;
        assembly ("memory-safe") {
            entered := tload(slot)
        }
        if (entered) revert ReentrantCall();
        assembly ("memory-safe") {
            tstore(slot, 1)
        }
        _;
        assembly ("memory-safe") {
            tstore(slot, 0)
        }
    }
}
