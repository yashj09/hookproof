// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickBitmap} from "@uniswap/v4-core/src/libraries/TickBitmap.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {SimResult} from "../src/CoreSim.sol";
import {CoreSimLens, ICoreSimLens} from "../src/CoreSimLens.sol";
import {CoreSimTestUtils, SwapLocker} from "./CoreSimTestUtils.sol";

contract CoreSimForkTest is CoreSimTestUtils {
    using StateLibrary for IPoolManager;

    uint256 private constant BASE_BLOCK = 66_460_000;
    uint256 private constant Q96 = 1 << 96;
    IPoolManager private constant MANAGER = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    ICoreSimLens private constant LENS = ICoreSimLens(0x00000000000000000000000000000000c0De51A1);

    address private constant NATIVE = address(0);
    address private constant WETH = 0x4200000000000000000000000000000000000006;
    address private constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address private constant CBBTC = 0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf;
    address private constant VIRTUAL = 0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b;
    address private constant AERO = 0x940181a94A35A4569E4529A3CDfB74e38FD98631;
    address private constant DEGEN = 0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed;
    address private constant BRETT = 0x532f27101965dd16442E59d40670FaF5eBB142E4;
    address private constant DAI = 0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb;
    address private constant EURC = 0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42;

    SwapLocker private locker;

    struct Fixture {
        PoolKey key;
        int24 lowerLimitTick;
        int24 upperLimitTick;
    }

    struct Coverage {
        uint256 cases;
        uint256 crossingCases;
        uint256 multiTickCases;
        uint256 initializedCrossings;
    }

    function setUp() external {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (bytes(rpc).length == 0) rpc = "https://base-rpc.publicnode.com";
        vm.createSelectFork(rpc, BASE_BLOCK);
        assertEq(block.chainid, 8453, "fork is Base mainnet");
        vm.etch(address(LENS), type(CoreSimLens).runtimeCode);
        locker = new SwapLocker(MANAGER);
    }

    function test_baseSwapDifferential() external {
        Fixture[12] memory pools = _corpus();
        Coverage memory total;
        for (uint256 p; p < pools.length; ++p) {
            Fixture memory pool = pools[p];
            PoolKey memory key = pool.key;
            PoolId id = key.toId();
            (uint160 price, int24 tick,,) = MANAGER.getSlot0(id);
            uint128 liquidity = MANAGER.getLiquidity(id);
            assertGt(liquidity, 0, "corpus pool has active liquidity at the fork block");

            uint256 poolCrossingCases = total.crossingCases;
            for (uint256 mode; mode < 4; ++mode) {
                bool zeroForOne = mode < 2;
                bool exactIn = mode % 2 == 0;
                uint160 limit = TickMath.getSqrtPriceAtTick(zeroForOne ? pool.lowerLimitTick : pool.upperLimitTick);
                uint256 reserve = zeroForOne == exactIn
                    ? FullMath.mulDiv(liquidity, Q96, price)
                    : FullMath.mulDiv(liquidity, price, Q96);
                int256[6] memory sizes = [
                    int256(1),
                    int256(1 + reserve / 1_000_000),
                    int256(1 + reserve / 10_000),
                    int256(1 + reserve / 100),
                    int256(1 + reserve / 2),
                    int256(1 + reserve * 8)
                ];
                for (uint256 i; i < sizes.length; ++i) {
                    int256 amount = exactIn ? -sizes[i] : sizes[i];
                    SwapParams memory params = SwapParams(zeroForOne, amount, limit);
                    SimResult memory result = LENS.simulate(key, zeroForOne, amount, limit);
                    assertSwap(locker, key, params, result);
                    uint256 crossed = _countInitialized(id, tick, result.tickAfter, key.tickSpacing);
                    assertEq(
                        result.ticksCrossed, crossed, "ticksCrossed equals initialized boundaries between slot0 ticks"
                    );
                    ++total.cases;
                    if (crossed != 0) ++total.crossingCases;
                    if (crossed >= 5) ++total.multiTickCases;
                    total.initializedCrossings += crossed;
                }
            }
            assertGt(total.crossingCases, poolCrossingCases, "corpus pool exercises an initialized tick crossing");
        }

        assertEq(total.cases, 288, "six amounts times four swap modes times twelve pools");
        assertGt(total.multiTickCases, 0, "corpus exercises swaps crossing at least five initialized ticks");
        emit log_named_uint("Base fork block", BASE_BLOCK);
        emit log_named_uint("Hookless pools", pools.length);
        emit log_named_uint("Exact swap comparisons", total.cases);
        emit log_named_uint("Cases crossing initialized ticks", total.crossingCases);
        emit log_named_uint("Cases crossing five or more initialized ticks", total.multiTickCases);
        emit log_named_uint("Initialized tick crossings", total.initializedCrossings);
    }

    function test_gasNonCrossing() external {
        _measureLens(SwapParams(false, -1e6, TickMath.getSqrtPriceAtTick(-204240)), 0);
    }

    function test_gasFiveCrossings() external {
        _measureLens(SwapParams(false, -1e18, TickMath.getSqrtPriceAtTick(-204240)), 5);
    }

    function _measureLens(SwapParams memory params, uint32 expectedCrossings) private {
        PoolKey memory key = _hookless(NATIVE, USDC, 3000, 60);
        vm.cool(address(MANAGER));
        SimResult memory result =
            LENS.simulate(key, params.zeroForOne, params.amountSpecified, params.sqrtPriceLimitX96);
        uint256 gasUsed = vm.lastFrameGas().gasTotalUsed;
        assertEq(result.ticksCrossed, expectedCrossings, "gas sample crosses the expected number of initialized ticks");
        assertGt(result.amount0, 0, "gas sample receives nonzero output");
        assertSwap(locker, key, params, result);
        emit log_named_uint("Initialized ticks crossed", expectedCrossings);
        emit log_named_uint("CoreSimLens.simulate gas", gasUsed);
    }

    function _countInitialized(PoolId id, int24 beforeTick, int24 afterTick, int24 spacing)
        private
        view
        returns (uint256 crossings)
    {
        (int24 lower, int24 upper) = beforeTick < afterTick ? (beforeTick, afterTick) : (afterTick, beforeTick);
        // An initialized boundary is crossed when its tick lies in (lower, upper].
        int24 first = TickBitmap.compress(lower, spacing) + 1;
        int24 last = TickBitmap.compress(upper, spacing);
        if (first > last) return 0;
        (int16 firstWord, uint8 firstBit) = TickBitmap.position(first);
        (int16 lastWord, uint8 lastBit) = TickBitmap.position(last);
        for (int16 word = firstWord; word <= lastWord; ++word) {
            uint256 bitmap = MANAGER.getTickBitmap(id, word);
            if (word == firstWord) bitmap &= type(uint256).max << firstBit;
            if (word == lastWord) bitmap &= type(uint256).max >> (255 - lastBit);
            while (bitmap != 0) {
                bitmap &= bitmap - 1;
                ++crossings;
            }
        }
    }

    function _corpus() private pure returns (Fixture[12] memory) {
        // Limits stop each direction at its eighth initialized tick or the last within 5,000 ticks.
        // Comments give the block numbers of the corresponding Initialize events.
        return [
            Fixture(_hookless(NATIVE, USDC, 3000, 60), -204_960, -204_000), // 25_692_753
            Fixture(_hookless(NATIVE, USDC, 500, 10), -204_850, -204_260), // 25_384_555
            Fixture(_hookless(NATIVE, CBBTC, 500, 10), -265_290, -265_040), // 25_806_730
            Fixture(_hookless(USDC, CBBTC, 500, 10), -60_830, -60_210), // 25_699_502
            Fixture(_hookless(NATIVE, VIRTUAL, 3000, 60), 83_940, 90_540), // 25_696_565
            Fixture(_hookless(NATIVE, AERO, 3000, 60), 83_340, 85_140), // 25_427_979
            Fixture(_hookless(NATIVE, DEGEN, 3000, 60), 144_300, 149_820), // 25_774_825
            Fixture(_hookless(NATIVE, BRETT, 3000, 60), 128_040, 135_540), // 26_249_701
            Fixture(_hookless(WETH, USDC, 3000, 60), -209_040, -203_160), // 30_777_083
            Fixture(_hookless(DAI, USDC, 500, 10), -277_380, -275_370), // 28_511_055
            Fixture(_hookless(EURC, USDC, 500, 10), -2_220, 1_130), // 28_041_609
            Fixture(_hookless(NATIVE, DAI, 3000, 60), 67_920, 74_580) // 25_972_164
        ];
    }

    function _hookless(address currency0, address currency1, uint24 fee, int24 spacing)
        private
        pure
        returns (PoolKey memory)
    {
        return PoolKey(Currency.wrap(currency0), Currency.wrap(currency1), fee, spacing, IHooks(address(0)));
    }
}
