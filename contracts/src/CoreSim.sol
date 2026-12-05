// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {BitMath} from "@uniswap/v4-core/src/libraries/BitMath.sol";
import {LiquidityMath} from "@uniswap/v4-core/src/libraries/LiquidityMath.sol";
import {Pool} from "@uniswap/v4-core/src/libraries/Pool.sol";
import {ProtocolFeeLibrary} from "@uniswap/v4-core/src/libraries/ProtocolFeeLibrary.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {SwapMath} from "@uniswap/v4-core/src/libraries/SwapMath.sol";
import {TickBitmap} from "@uniswap/v4-core/src/libraries/TickBitmap.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

// Amounts follow BalanceDelta: negative is paid, positive is received.
struct SimResult {
    int256 amount0;
    int256 amount1;
    uint160 sqrtPriceX96After;
    int24 tickAfter;
    uint32 ticksCrossed;
    uint24 lpFee;
    uint24 protocolFee;
}

library CoreSim {
    using ProtocolFeeLibrary for uint24;
    using ProtocolFeeLibrary for uint16;
    using SafeCast for int256;
    using SafeCast for uint256;
    using StateLibrary for IPoolManager;

    struct SwapState {
        int256 remaining;
        int256 calculated;
        uint128 liquidity;
    }

    function simulate(
        IPoolManager manager,
        PoolKey memory key,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96
    ) internal view returns (SimResult memory result) {
        if (amountSpecified == 0) revert IPoolManager.SwapAmountCannotBeZero();

        PoolId id = key.toId();
        uint24 packedProtocolFee;
        (result.sqrtPriceX96After, result.tickAfter, packedProtocolFee, result.lpFee) = manager.getSlot0(id);
        if (result.sqrtPriceX96After == 0) revert Pool.PoolNotInitialized();

        uint16 directionalFee = zeroForOne ? packedProtocolFee.getZeroForOneFee() : packedProtocolFee.getOneForZeroFee();
        result.protocolFee = directionalFee;
        uint24 swapFee = directionalFee == 0 ? result.lpFee : directionalFee.calculateSwapFee(result.lpFee);
        bool exactIn = amountSpecified < 0;
        if (!exactIn && swapFee >= SwapMath.MAX_SWAP_FEE) revert Pool.InvalidFeeForExactOut();

        uint160 price = result.sqrtPriceX96After;
        if (zeroForOne ? sqrtPriceLimitX96 >= price : sqrtPriceLimitX96 <= price) {
            revert Pool.PriceLimitAlreadyExceeded(price, sqrtPriceLimitX96);
        }
        if (zeroForOne ? sqrtPriceLimitX96 <= TickMath.MIN_SQRT_PRICE : sqrtPriceLimitX96 >= TickMath.MAX_SQRT_PRICE) {
            revert Pool.PriceLimitOutOfBounds(sqrtPriceLimitX96);
        }

        SwapState memory state = SwapState(amountSpecified, 0, manager.getLiquidity(id));
        while (state.remaining != 0 && result.sqrtPriceX96After != sqrtPriceLimitX96) {
            uint160 startPrice = result.sqrtPriceX96After;
            (int24 next, bool initialized) =
                nextInitializedTickWithinOneWord(manager, id, result.tickAfter, key.tickSpacing, zeroForOne);
            if (next < TickMath.MIN_TICK) next = TickMath.MIN_TICK;
            if (next > TickMath.MAX_TICK) next = TickMath.MAX_TICK;
            uint160 nextPrice = TickMath.getSqrtPriceAtTick(next);

            uint256 amountIn;
            uint256 amountOut;
            uint256 feeAmount;
            (result.sqrtPriceX96After, amountIn, amountOut, feeAmount) = SwapMath.computeSwapStep(
                startPrice,
                SwapMath.getSqrtPriceTarget(zeroForOne, nextPrice, sqrtPriceLimitX96),
                state.liquidity,
                state.remaining,
                swapFee
            );

            int256 paid = (amountIn + feeAmount).toInt256();
            int256 received = amountOut.toInt256();
            unchecked {
                state.remaining = exactIn ? state.remaining + paid : state.remaining - received;
            }
            state.calculated = exactIn ? state.calculated + received : state.calculated - paid;

            if (result.sqrtPriceX96After == nextPrice) {
                if (initialized) {
                    (, int128 liquidityNet) = manager.getTickLiquidity(id, next);
                    state.liquidity = LiquidityMath.addDelta(state.liquidity, zeroForOne ? -liquidityNet : liquidityNet);
                    ++result.ticksCrossed;
                }
                // Core stores the tick to the left of the boundary when crossing leftward.
                result.tickAfter = zeroForOne ? next - 1 : next;
            } else if (result.sqrtPriceX96After != startPrice) {
                result.tickAfter = TickMath.getTickAtSqrtPrice(result.sqrtPriceX96After);
            }
        }

        int128 specified;
        unchecked {
            specified = (amountSpecified - state.remaining).toInt128();
        }
        int128 other = state.calculated.toInt128();
        (result.amount0, result.amount1) = zeroForOne != exactIn ? (other, specified) : (specified, other);
    }

    function nextInitializedTickWithinOneWord(
        IPoolManager manager,
        PoolId id,
        int24 tick,
        int24 spacing,
        bool zeroForOne
    ) private view returns (int24 next, bool initialized) {
        int24 compressed = TickBitmap.compress(tick, spacing);
        if (!zeroForOne) ++compressed;
        (int16 wordPosition, uint8 bit) = TickBitmap.position(compressed);
        uint256 bitmap = manager.getTickBitmap(id, wordPosition);

        uint256 mask = zeroForOne ? type(uint256).max >> (255 - bit) : ~((uint256(1) << bit) - 1);
        uint256 masked = bitmap & mask;
        initialized = masked != 0;
        uint8 nextBit = zeroForOne
            ? (initialized ? BitMath.mostSignificantBit(masked) : 0)
            : (initialized ? BitMath.leastSignificantBit(masked) : 255);
        next = (compressed - int24(uint24(bit)) + int24(uint24(nextBit))) * spacing;
    }
}
