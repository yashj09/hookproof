// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {Pool} from "@uniswap/v4-core/src/libraries/Pool.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {CoreSim, SimResult} from "../src/CoreSim.sol";
import {CoreSimTestUtils, SwapLocker, TestToken} from "./CoreSimTestUtils.sol";

contract FeeOverrideHook {
    function beforeSwap(address, PoolKey calldata, SwapParams calldata, bytes calldata)
        external
        pure
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, LPFeeLibrary.OVERRIDE_FEE_FLAG | 900_000);
    }
}

contract CoreSimFuzzTest is CoreSimTestUtils {
    uint256 private constant Q96 = 1 << 96;
    PoolManager private manager;
    SwapLocker private locker;
    Currency private currency0;
    Currency private currency1;

    function setUp() external {
        manager = new PoolManager(address(this));
        manager.setProtocolFeeController(address(this));
        locker = new SwapLocker(manager);
        address tokenA = address(new TestToken());
        address tokenB = address(new TestToken());
        (currency0, currency1) = tokenA < tokenB
            ? (Currency.wrap(tokenA), Currency.wrap(tokenB))
            : (Currency.wrap(tokenB), Currency.wrap(tokenA));
    }

    function testFuzz_exactSwap(uint256 seed, uint128 amountSeed, uint80 limitSeed, bool zeroForOne, bool exactIn)
        external
    {
        uint24 fee = uint24(seed % 1_000_001);
        // Above 999_000 pips the composite with a protocol fee can reach 100%, where both sides revert; test_maxFee covers that.
        if (!exactIn && fee > 999_000) fee = 999_000;
        int24 spacing = int24(uint24(1 + (seed >> 24) % 200));
        int24 center = int24(uint24((seed >> 40) % 601)) - 300;
        uint24 fee0 = uint24((seed >> 56) % 1001);
        uint24 fee1 = uint24((seed >> 72) % 1001);

        PoolKey memory key = PoolKey(currency0, currency1, fee, spacing, IHooks(address(0)));
        uint160 price = TickMath.getSqrtPriceAtTick(center * spacing) + uint160(seed >> 88 & 1);
        manager.initialize(key, price);
        manager.setProtocolFee(key, fee0 | (fee1 << 12));

        (ModifyLiquidityParams[] memory positions, uint128 liquidity) = _positions(seed, center, spacing);
        locker.addPositions(key, positions);

        uint256 reserve =
            zeroForOne == exactIn ? FullMath.mulDiv(liquidity, Q96, price) : FullMath.mulDiv(liquidity, price, Q96);
        int256 amount = int256(bound(amountSeed, 1, 1 + reserve * 4));
        int24 limitTick = (center + (zeroForOne ? -1 : int24(1)) * int24(uint24(1 + limitSeed % 375))) * spacing;
        uint160 boundary = TickMath.getSqrtPriceAtTick(limitTick);
        // Include exact tick limits and prices between ticks.
        uint160 limit = limitSeed & 1 == 0 ? boundary : boundary + 1;
        SwapParams memory params = SwapParams(zeroForOne, exactIn ? -amount : amount, limit);

        SimResult memory result = CoreSim.simulate(manager, key, params.zeroForOne, params.amountSpecified, limit);
        assertSwap(locker, key, params, result);
        assertEq(result.lpFee, fee, "reported LP fee equals the stored fee");
        assertEq(result.protocolFee, zeroForOne ? fee0 : fee1, "reported protocol fee is directional");
    }

    function test_dynamicPoolUsesStoredFee() external {
        address hook = address(uint160(0x10000) | Hooks.BEFORE_SWAP_FLAG);
        vm.etch(hook, type(FeeOverrideHook).runtimeCode);
        uint24 storedFee = 4000;
        PoolKey memory key = PoolKey(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 1, IHooks(hook));
        PoolKey memory control = PoolKey(currency0, currency1, storedFee, 1, IHooks(address(0)));
        manager.initialize(key, uint160(Q96));
        manager.initialize(control, uint160(Q96));
        vm.prank(hook);
        manager.updateDynamicLPFee(key, storedFee);

        (ModifyLiquidityParams[] memory positions,) = _positions(1, 0, 1);
        locker.addPositions(key, positions);
        locker.addPositions(control, positions);
        SwapParams memory params = SwapParams(true, -1e16, TickMath.getSqrtPriceAtTick(-10));
        SimResult memory result =
            CoreSim.simulate(manager, key, params.zeroForOne, params.amountSpecified, params.sqrtPriceLimitX96);
        assertEq(result.lpFee, storedFee, "dynamic pool uses its stored fee");
        assertSwap(locker, control, params, result);

        (BalanceDelta hooked,,) = locker.observeSwap(key, params);
        assertLt(hooked.amount1(), result.amount1, "the real hook override lowers output");
    }

    function test_maxFee() external {
        PoolKey memory key = PoolKey(currency0, currency1, 1_000_000, 1, IHooks(address(0)));
        manager.initialize(key, uint160(Q96));
        (ModifyLiquidityParams[] memory positions,) = _positions(1, 0, 1);
        locker.addPositions(key, positions);
        manager.setProtocolFee(key, 17);
        uint160 limit = TickMath.getSqrtPriceAtTick(-10);
        SwapParams memory params = SwapParams(true, -1e12, limit);
        assertSwap(locker, key, params, CoreSim.simulate(manager, key, true, -1e12, limit));

        vm.expectRevert(Pool.InvalidFeeForExactOut.selector);
        this.simulate(key, SwapParams(true, 1, limit));
        vm.expectRevert(Pool.InvalidFeeForExactOut.selector);
        locker.observeSwap(key, SwapParams(true, 1, limit));
    }

    function simulate(PoolKey memory key, SwapParams memory params) external view returns (SimResult memory) {
        return CoreSim.simulate(manager, key, params.zeroForOne, params.amountSpecified, params.sqrtPriceLimitX96);
    }

    function _positions(uint256 seed, int24 center, int24 spacing)
        private
        pure
        returns (ModifyLiquidityParams[] memory positions, uint128 liquidity)
    {
        positions = new ModifyLiquidityParams[](6);
        for (uint256 i; i < positions.length; ++i) {
            uint256 random = uint256(keccak256(abi.encode(seed, i)));
            int24 lower;
            int24 upper;
            if (i < 3) {
                lower = -int24(uint24(1 + random % 18));
                upper = int24(uint24(1 + (random >> 16) % 18));
            } else {
                int24 near = int24(uint24(2 + random % 345));
                int24 far = near + int24(uint24(1 + (random >> 16) % 18));
                (lower, upper) = i == 3 || (i == 5 && (random >> 32) & 1 == 0) ? (-far, -near) : (near, far);
            }
            uint128 positionLiquidity = uint128(1e8 + (random >> 48) % 1e23);
            if (i < 3) liquidity += positionLiquidity;
            positions[i] = ModifyLiquidityParams(
                (center + lower) * spacing, (center + upper) * spacing, int256(uint256(positionLiquidity)), bytes32(i)
            );
        }
    }
}
