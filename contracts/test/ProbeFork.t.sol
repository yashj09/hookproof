// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {CheckedSwap} from "../src/CheckedSwap.sol";
import {HookBond} from "../src/HookBond.sol";
import {TransientLock} from "../src/ProbeSwap.sol";
import {ProbeVerifier} from "../src/ProbeVerifier.sol";
import {
    Verdict,
    FLAG_SENDER_DISCRIMINATION,
    FLAG_QUOTE_MISMATCH,
    FLAG_TAKE_OVER_CORE,
    FLAG_EXCEEDS_DECLARED
} from "../src/Verdict.sol";
import {SwapLocker, TestToken} from "./CoreSimTestUtils.sol";

contract MockAfterSwap {
    IPoolManager private immutable manager;
    address private immutable router;
    address private immutable quoter;
    uint16 private immutable feeBps;
    bool private immutable discriminate;
    bool private immutable refuseRouterAndQuoter;

    error Refused();

    constructor(ProbeVerifier verifier, uint16 feeBps_, bool discriminate_, bool refuseRouterAndQuoter_) {
        manager = verifier.POOL_MANAGER();
        router = address(verifier.ROUTER());
        quoter = address(verifier.QUOTER());
        feeBps = feeBps_;
        discriminate = discriminate_;
        refuseRouterAndQuoter = refuseRouterAndQuoter_;
    }

    function afterSwap(
        address sender,
        PoolKey calldata key,
        SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata
    ) external returns (bytes4, int128 fee) {
        if (sender == router || sender == quoter) {
            if (refuseRouterAndQuoter) revert Refused();
            if (discriminate) return (IHooks.afterSwap.selector, 0);
        }
        int128 output = params.zeroForOne ? delta.amount1() : delta.amount0();
        fee = int128(int256(output) * int256(uint256(feeBps)) / 10_000);
        if (fee != 0) manager.take(params.zeroForOne ? key.currency1 : key.currency0, address(this), uint128(fee));
        return (IHooks.afterSwap.selector, fee);
    }
}

contract ReentrantHook {
    ProbeVerifier private immutable verifier;

    constructor(ProbeVerifier verifier_) {
        verifier = verifier_;
    }

    function afterSwap(address, PoolKey calldata key, SwapParams calldata, BalanceDelta, bytes calldata)
        external
        returns (bytes4, int128)
    {
        verifier.probe(key, true, 1, "");
        return (IHooks.afterSwap.selector, 0);
    }
}

contract RejectETH {
    receive() external payable {
        revert();
    }
}

contract ProbeForkTest is Test {
    using StateLibrary for IPoolManager;

    uint256 private constant BASE_BLOCK = 66_460_000;
    uint128 private constant AMOUNT = 1 ether;
    IPoolManager private constant MANAGER = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    address private constant PROBER = address(0xA11CE);
    address private constant BONDER = address(0xB0B);
    uint160 private constant HOOK_FLAGS = Hooks.AFTER_SWAP_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;

    ProbeVerifier private verifier;
    CheckedSwap private checkedSwap;
    HookBond private bond;
    SwapLocker private locker;
    Currency private currency0;
    Currency private currency1;

    function setUp() external {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (bytes(rpc).length == 0) rpc = "https://base-rpc.publicnode.com";
        vm.createSelectFork(rpc, BASE_BLOCK);
        assertEq(block.chainid, 8453, "fork is Base mainnet");
        verifier = new ProbeVerifier();
        checkedSwap = new CheckedSwap(MANAGER, verifier);
        bond = verifier.bond();
        locker = new SwapLocker(MANAGER);

        address tokenA = address(new TestToken());
        address tokenB = address(new TestToken());
        (currency0, currency1) = tokenA < tokenB
            ? (Currency.wrap(tokenA), Currency.wrap(tokenB))
            : (Currency.wrap(tokenB), Currency.wrap(tokenA));
        TestToken(Currency.unwrap(currency0)).mint(PROBER, 10 * AMOUNT);
        vm.startPrank(PROBER);
        TestToken(Currency.unwrap(currency0)).approve(address(verifier), type(uint256).max);
        TestToken(Currency.unwrap(currency0)).approve(address(checkedSwap), type(uint256).max);
        vm.stopPrank();
    }

    function test_honest() external {
        PoolKey memory key = _mockPool(0, false, false);
        uint256 beforeBalance = key.currency1.balanceOf(PROBER);
        (Verdict memory verdict, uint256 gasUsed) = _probe(key);
        assertEq(verdict.flags, 0, "honest hook has no flags");
        assertEq(verdict.takeBps, 0, "honest hook takes zero bps");
        assertEq(verdict.actualOut, verdict.coreOut, "honest delivery equals hookless replay");
        assertEq(verdict.freshOut, verdict.coreOut, "fresh path matches hookless replay");
        assertEq(verdict.routerOut, verdict.coreOut, "router path matches hookless replay");
        assertEq(verdict.quoterOut, verdict.coreOut, "quoter matches hookless replay");
        assertEq(
            key.currency1.balanceOf(PROBER) - beforeBalance, verdict.actualOut, "recipient received recorded output"
        );
        assertEq(key.currency0.balanceOf(PROBER), 9 * AMOUNT, "exactly one user's input was spent");
        assertEq(
            TestToken(Currency.unwrap(key.currency0))
                .allowance(address(verifier.routerProbe()), address(verifier.PERMIT2())),
            0,
            "simulated Permit2 approval rolled back"
        );
        emit log_named_uint("Full honest ERC-20 probe gas", gasUsed);
    }

    function test_feeTakerAndCheckedSwap() external {
        PoolKey memory key = _mockPool(100, false, false);
        address hook = address(key.hooks);
        (Verdict memory verdict,) = _probe(key);
        assertEq(verdict.flags, FLAG_TAKE_OVER_CORE, "only take-over-core is flagged");
        assertApproxEqAbs(verdict.takeBps, 100, 1, "afterSwap takes about 100 bps");
        assertEq(verdict.quoterOut, verdict.actualOut, "quoter reports the same fee");
        assertEq(verdict.freshOut, verdict.actualOut, "preview includes the hook return delta");
        assertEq(verdict.routerOut, verdict.actualOut, "router pays the same fee");
        assertEq(key.currency1.balanceOf(hook), uint256(verdict.takeVsCore), "hook received one fee");

        (uint160 beforePrice,,,) = MANAGER.getSlot0(key.toId());
        uint256 beforeBalance = key.currency1.balanceOf(PROBER);
        vm.prank(PROBER);
        vm.expectPartialRevert(CheckedSwap.InsufficientOutput.selector);
        checkedSwap.swap(key, true, AMOUNT, 50, 0);
        (uint160 afterPrice,,,) = MANAGER.getSlot0(key.toId());
        assertEq(afterPrice, beforePrice, "rejected swap rolls back price movement");
        assertEq(key.currency1.balanceOf(PROBER), beforeBalance, "rejected swap rolls back output transfer");

        vm.prank(PROBER);
        vm.expectPartialRevert(CheckedSwap.InsufficientOutput.selector);
        checkedSwap.swap(key, true, AMOUNT, 150, type(uint128).max);

        vm.prank(PROBER);
        uint128 delivered = checkedSwap.swap(key, true, AMOUNT, 150, 0);
        assertEq(key.currency1.balanceOf(PROBER) - beforeBalance, delivered, "accepted swap delivers measured output");
    }

    function test_exceedsDeclaredWhileWithdrawalPending() external {
        PoolKey memory key = _mockPool(100, false, false);
        address hook = address(key.hooks);
        _bond(hook, 50);
        vm.prank(BONDER);
        bond.requestWithdrawal(hook);

        uint256 balanceBefore = PROBER.balance;
        (Verdict memory verdict,) = _probe(key);
        assertEq(verdict.flags, FLAG_TAKE_OVER_CORE | FLAG_EXCEEDS_DECLARED, "take exceeds the bonded declaration");
        assertEq(PROBER.balance - balanceBefore, 1 ether, "bond pays the prober during the withdrawal delay");
        (,,, uint256 amount) = bond.bonds(hook);
        assertEq(amount, 0, "slashed bond is consumed");
    }

    function test_senderDiscriminatorSlashes() external {
        PoolKey memory key = _mockPool(200, true, false);
        address hook = address(key.hooks);
        _bond(hook, 250);
        uint256 balanceBefore = PROBER.balance;

        (Verdict memory verdict, uint256 gasUsed) = _probe(key);
        assertEq(
            verdict.flags,
            FLAG_SENDER_DISCRIMINATION | FLAG_QUOTE_MISMATCH | FLAG_TAKE_OVER_CORE,
            "sender discrimination slashes even below the declaration"
        );
        assertEq(verdict.quoterOut, verdict.coreOut, "quoter is exempt");
        assertEq(verdict.routerOut, verdict.coreOut, "UniversalRouter is exempt");
        assertEq(verdict.freshOut, verdict.actualOut, "both fresh proxies pay the fee");
        assertApproxEqAbs(verdict.takeBps, 200, 1, "fresh proxies pay about 200 bps");
        assertEq(PROBER.balance - balanceBefore, 1 ether, "slash pays the caller");
        assertEq(address(bond).balance, 0, "bond escrow has paid out");

        vm.prank(PROBER);
        vm.expectRevert(abi.encodeWithSelector(CheckedSwap.SenderDiscrimination.selector, hook));
        checkedSwap.swap(key, true, AMOUNT, 1_000, 0);
        emit log_named_uint("Full ERC-20 sender-discrimination probe gas with slash", gasUsed);
    }

    function test_refusedPathsAreRecorded() external {
        PoolKey memory key = _mockPool(0, false, true);
        vm.prank(PROBER);
        uint32 id = verifier.probe(key, true, AMOUNT, "");
        Verdict memory verdict = verifier.latest(address(key.hooks));
        assertEq(
            verifier.pathFailures(id),
            verifier.QUOTER_REFUSED() | verifier.ROUTER_REFUSED(),
            "failed paths are recorded"
        );
        assertEq(verdict.flags, FLAG_SENDER_DISCRIMINATION, "only one sender path refused");
        assertEq(verdict.actualOut, verdict.freshOut, "fresh sender can still execute");
    }

    function test_slashRewardCanBeClaimedWhenProberRejectsEth() external {
        PoolKey memory key = _mockPool(100, false, false);
        _bond(address(key.hooks), 50);
        vm.etch(PROBER, type(RejectETH).runtimeCode);
        _probe(key);
        assertEq(bond.pendingRewards(PROBER), 1 ether, "rejecting ETH cannot veto the slash");
        uint256 beforeBalance = BONDER.balance;
        vm.prank(PROBER);
        bond.claimReward(payable(BONDER));
        assertEq(BONDER.balance - beforeBalance, 1 ether, "prober can direct the reward to an accepting address");
        assertEq(bond.pendingRewards(PROBER), 0, "reward cannot be claimed twice");
    }

    function test_delayedWithdrawalAndSlashAuthorization() external {
        address hook = address(0x1234);
        _bond(hook, 100);
        vm.expectRevert(HookBond.Unauthorized.selector);
        bond.slash(hook, 1);
        vm.startPrank(BONDER);
        vm.expectRevert(HookBond.WithdrawalUnavailable.selector);
        bond.withdraw(hook, payable(BONDER));
        bond.requestWithdrawal(hook);
        vm.expectRevert(HookBond.WithdrawalUnavailable.selector);
        bond.withdraw(hook, payable(BONDER));
        vm.warp(block.timestamp + bond.WITHDRAWAL_DELAY());
        bond.withdraw(hook, payable(BONDER));
        vm.stopPrank();
        assertEq(BONDER.balance, 1 ether, "bonder receives escrow after the delay");
    }

    function test_realBaseHookedPool() external {
        // ETH/GOTF pool with UniversalRouter flow in the agent's Base scan.
        PoolKey memory key = PoolKey(
            Currency.wrap(address(0)),
            Currency.wrap(0x389BB51Aaef529a000b47F6C8AD73F8e6526aF8F),
            0,
            60,
            IHooks(0x1FB7e4e030B0f762d1380B8D3017E4dB8938A145)
        );
        uint128 amount = 0.001 ether;
        vm.deal(PROBER, amount);
        uint256 beforeBalance = key.currency1.balanceOf(PROBER);
        vm.prank(PROBER);
        uint32 id = verifier.probe{value: amount}(key, true, amount, "");
        uint256 gasUsed = vm.lastFrameGas().gasTotalUsed;
        Verdict memory verdict = verifier.latest(address(key.hooks));
        assertEq(verdict.hook, address(key.hooks), "record identifies the hook");
        assertEq(verdict.poolId, PoolId.unwrap(key.toId()), "record identifies the pool");
        assertEq(verdict.blockNumber, BASE_BLOCK, "record identifies the fork block");
        assertEq(verdict.probeId, id, "record identifies the probe");
        assertEq(verdict.amountIn, amount, "record identifies the input amount");
        assertTrue(verdict.zeroForOne, "record identifies the swap direction");
        assertEq(verifier.proberOf(id), PROBER, "record identifies the prober");
        assertGt(verdict.coreOut, 0, "hookless counterfactual has output");
        assertGt(verdict.actualOut, 0, "real swap delivers output");
        assertEq(key.currency1.balanceOf(PROBER) - beforeBalance, verdict.actualOut, "record matches delivered output");
        assertEq(verdict.takeVsCore, int256(uint256(verdict.coreOut)) - int256(uint256(verdict.actualOut)));
        assertEq(verdict.takeBps, verdict.takeVsCore > 0 ? uint256(verdict.takeVsCore) * 10_000 / verdict.coreOut : 0);
        emit log_named_bytes32("Base hooked pool", verdict.poolId);
        emit log_named_uint("Real pool core output", verdict.coreOut);
        emit log_named_uint("Real pool quoter output", verdict.quoterOut);
        emit log_named_uint("Real pool UniversalRouter output", verdict.routerOut);
        emit log_named_uint("Real pool fresh preview output", verdict.freshOut);
        emit log_named_uint("Real pool actual output", verdict.actualOut);
        emit log_named_uint("Real pool take bps", verdict.takeBps);
        emit log_named_uint("Real pool flags", verdict.flags);
        emit log_named_uint("Real pool path failures", verifier.pathFailures(id));
        emit log_named_uint("Full real-pool native-input probe gas", gasUsed);
    }

    function test_nativeOutput() external {
        address usdc = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
        PoolKey memory key = PoolKey(Currency.wrap(address(0)), Currency.wrap(usdc), 3000, 60, IHooks(address(0)));
        uint128 amount = 1e6;
        deal(usdc, PROBER, 2 * amount);
        uint256 beforeBalance = PROBER.balance;
        vm.startPrank(PROBER);
        TestToken(usdc).approve(address(verifier), amount);
        TestToken(usdc).approve(address(checkedSwap), amount);
        uint32 id = verifier.probe(key, false, amount, "");
        vm.stopPrank();
        Verdict memory verdict = verifier.latest(address(0));
        assertEq(verifier.pathFailures(id), 0, "all native-output observation paths completed");
        assertEq(verdict.actualOut, verdict.coreOut, "hookless native delivery matches replay");
        assertEq(verdict.routerOut, verdict.actualOut, "router can take native output");
        assertEq(PROBER.balance - beforeBalance, verdict.actualOut, "prober received native output");

        beforeBalance = PROBER.balance;
        vm.prank(PROBER);
        uint128 delivered = checkedSwap.swap(key, false, amount, 0, 1);
        assertEq(PROBER.balance - beforeBalance, delivered, "checked swap delivered native output");
    }

    function test_reentrantHookRollsBackProbe() external {
        address hook = _install(address(new ReentrantHook(verifier)).code);
        PoolKey memory key = _initPool(hook);
        bytes memory expected = abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            hook,
            IHooks.afterSwap.selector,
            abi.encodeWithSelector(TransientLock.ReentrantCall.selector),
            abi.encodePacked(Hooks.HookCallFailed.selector)
        );

        vm.prank(PROBER);
        vm.expectRevert(expected);
        verifier.probe(key, true, AMOUNT, "");
        assertEq(verifier.verdictCount(hook), 0, "reentrant failure leaves no verdict");
        assertEq(currency0.balanceOf(PROBER), 10 * AMOUNT, "reentrant failure refunds input by reverting");
    }

    function _probe(PoolKey memory key) private returns (Verdict memory verdict, uint256 gasUsed) {
        vm.prank(PROBER);
        uint32 id = verifier.probe(key, true, AMOUNT, "");
        gasUsed = vm.lastFrameGas().gasTotalUsed;
        verdict = verifier.latest(address(key.hooks));
        assertEq(verdict.probeId, id, "latest verdict is the probe that just completed");
        assertEq(verifier.verdictCount(address(key.hooks)), 1, "hook has one stored verdict");
        assertEq(verifier.pathFailures(id), 0, "all observation paths completed");
    }

    function _bond(address hook, uint16 declaredTakeBps) private {
        vm.deal(BONDER, 1 ether);
        vm.prank(BONDER);
        bond.postBond{value: 1 ether}(hook, declaredTakeBps);
    }

    function _mockPool(uint16 feeBps, bool discriminate, bool refuse) private returns (PoolKey memory) {
        return _initPool(_install(address(new MockAfterSwap(verifier, feeBps, discriminate, refuse)).code));
    }

    function _install(bytes memory code) private returns (address hook) {
        hook = address(uint160(0x10000) | HOOK_FLAGS);
        vm.etch(hook, code);
    }

    function _initPool(address hook) private returns (PoolKey memory key) {
        key = PoolKey(currency0, currency1, 500, 10, IHooks(hook));
        MANAGER.initialize(key, uint160(1) << 96);
        ModifyLiquidityParams[] memory positions = new ModifyLiquidityParams[](1);
        positions[0] = ModifyLiquidityParams(-1_000, 1_000, 1e24, bytes32(0));
        locker.addPositions(key, positions);
    }
}
