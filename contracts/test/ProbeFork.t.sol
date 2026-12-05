// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {CheckedSwap} from "../src/CheckedSwap.sol";
import {HookBond} from "../src/HookBond.sol";
import {TransientLock} from "../src/ProbeSwap.sol";
import {ProbeVerifier} from "../src/ProbeVerifier.sol";
import {RouterProbe} from "../src/RouterProbe.sol";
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
    bool private immutable refuseRouter;
    bool private immutable refuseQuoter;

    error Refused();

    constructor(ProbeVerifier verifier, uint16 feeBps_, bool discriminate_, bool refuseRouter_, bool refuseQuoter_) {
        manager = verifier.POOL_MANAGER();
        router = address(verifier.ROUTER());
        quoter = address(verifier.QUOTER());
        feeBps = feeBps_;
        discriminate = discriminate_;
        refuseRouter = refuseRouter_;
        refuseQuoter = refuseQuoter_;
    }

    function afterSwap(
        address sender,
        PoolKey calldata key,
        SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata
    ) external returns (bytes4, int128 fee) {
        if ((sender == router && refuseRouter) || (sender == quoter && refuseQuoter)) {
            revert Refused();
        }
        if (discriminate && (sender == router || sender == quoter)) return (IHooks.afterSwap.selector, 0);
        int128 output = params.zeroForOne ? delta.amount1() : delta.amount0();
        fee = int128(int256(output) * int256(uint256(feeBps)) / 10_000);
        if (fee != 0) manager.take(params.zeroForOne ? key.currency1 : key.currency0, address(this), uint128(fee));
        return (IHooks.afterSwap.selector, fee);
    }
}

contract RouterOnlyHook {
    address private immutable router;

    error Refused();

    constructor(ProbeVerifier verifier) {
        router = address(verifier.ROUTER());
    }

    function beforeSwap(address sender, PoolKey calldata, SwapParams calldata, bytes calldata)
        external
        view
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (sender != router) revert Refused();
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }
}

contract TransferFeeToken is TestToken {
    function transfer(address to, uint256 amount) public override returns (bool) {
        uint256 fee = amount / 100;
        _burn(msg.sender, fee);
        return super.transfer(to, amount - fee);
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        super.transferFrom(from, to, amount);
        _burn(to, amount / 100);
        return true;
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
        assertEq(uint8(verifier.realPath(verdict.probeId)), uint8(ProbeVerifier.RealPath.FRESH), "fresh swap committed");
        assertEq(verdict.flags, 0, "honest hook has no flags");
        assertEq(verdict.takeBps, 0, "honest hook takes zero bps");
        assertEq(verdict.actualOut, verdict.coreOut, "honest caller output equals hookless replay");
        assertEq(verdict.freshOut, verdict.coreOut, "fresh path matches hookless replay");
        assertEq(verdict.routerOut, verdict.coreOut, "router path matches hookless replay");
        assertEq(verdict.quoterOut, verdict.coreOut, "quoter matches hookless replay");
        assertEq(
            key.currency1.balanceOf(PROBER) - beforeBalance,
            verifier.deliveredOut(verdict.probeId),
            "recipient received recorded delivery"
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
        bytes32 poolId = PoolId.unwrap(key.toId());
        _bond(key, 50);
        vm.prank(BONDER);
        bond.requestWithdrawal(poolId);

        uint256 balanceBefore = PROBER.balance;
        (Verdict memory verdict,) = _probe(key);
        assertEq(verdict.flags, FLAG_TAKE_OVER_CORE | FLAG_EXCEEDS_DECLARED, "take exceeds the bonded declaration");
        assertEq(PROBER.balance - balanceBefore, 1 ether, "bond pays the prober during the withdrawal delay");
        (,,,, uint256 amount) = bond.bonds(poolId);
        assertEq(amount, 0, "slashed bond is consumed");
    }

    function test_senderDiscriminatorSlashes() external {
        PoolKey memory key = _mockPool(200, true, false);
        address hook = address(key.hooks);
        _bond(key, 250);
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

    function test_routerOnlyProbeAndCheckedSwap() external {
        address hook = _routerOnlyHook();
        PoolKey memory key = _initPool(hook);
        _bond(key, 0);
        vm.etch(Currency.unwrap(currency1), address(new TransferFeeToken()).code);

        uint256 beforeBalance = key.currency1.balanceOf(PROBER);
        vm.prank(PROBER);
        uint32 id = verifier.probe(key, true, AMOUNT, "");
        Verdict memory verdict = verifier.latest(hook);
        assertEq(uint8(verifier.realPath(id)), uint8(ProbeVerifier.RealPath.ROUTER), "router swap committed");
        assertEq(
            verifier.pathFailures(id), verifier.FRESH_REFUSED() | verifier.QUOTER_REFUSED(), "fresh and quoter refused"
        );
        assertEq(verdict.freshOut, 0, "fresh path records no output");
        assertEq(verdict.flags, FLAG_SENDER_DISCRIMINATION, "sender refusal is flagged");
        assertEq(verdict.actualOut, verdict.routerOut, "committed output matches router preview");
        assertEq(verdict.actualOut, verdict.coreOut, "router-only mock charges no hook take");
        uint128 probeDelivery = verifier.deliveredOut(id);
        assertEq(probeDelivery, key.currency1.balanceOf(PROBER) - beforeBalance, "prober received output");
        assertEq(probeDelivery, verdict.actualOut - verdict.actualOut / 100, "transfer fee only reduces delivery");
        assertEq(key.currency0.balanceOf(PROBER), 9 * AMOUNT, "only one probe input was spent");
        (,,,, uint256 bondAmount) = bond.bonds(verdict.poolId);
        assertEq(bondAmount, 1 ether, "fresh refusal leaves the pool bond intact");
        assertEq(PROBER.balance, 0, "refusal earns no reward");

        (uint160 beforePrice,,,) = MANAGER.getSlot0(key.toId());
        beforeBalance = key.currency1.balanceOf(PROBER);
        vm.prank(PROBER);
        vm.expectPartialRevert(CheckedSwap.InsufficientOutput.selector);
        checkedSwap.swap(key, true, AMOUNT, 50, 0);
        vm.prank(PROBER);
        vm.expectPartialRevert(CheckedSwap.InsufficientOutput.selector);
        checkedSwap.swap(key, true, AMOUNT, 200, type(uint128).max);
        (uint160 afterPrice,,,) = MANAGER.getSlot0(key.toId());
        assertEq(afterPrice, beforePrice, "rejected router swaps roll back the pool");
        assertEq(key.currency1.balanceOf(PROBER), beforeBalance, "rejected router swaps roll back delivery");
        assertEq(key.currency0.balanceOf(PROBER), 9 * AMOUNT, "rejected router swaps roll back funding");

        vm.prank(PROBER);
        uint128 delivered = checkedSwap.swap(key, true, AMOUNT, 200, 1);
        assertEq(key.currency1.balanceOf(PROBER) - beforeBalance, delivered, "checked router swap delivers net output");
        assertEq(key.currency0.balanceOf(PROBER), 8 * AMOUNT, "only one checked input was spent");
    }

    function test_routerOnlyNativePartialFillRefundsUnspentInput() external {
        PoolKey memory key = PoolKey(Currency.wrap(address(0)), currency1, 500, 200, IHooks(_routerOnlyHook()));
        vm.deal(address(locker), 100_000 ether);
        _initPool(key);

        uint128 amountIn = 100_000 ether;
        vm.deal(PROBER, amountIn);
        address router = address(verifier.ROUTER());
        vm.deal(router, 2 ether);
        uint256 managerBalance = address(MANAGER).balance;
        vm.prank(PROBER);
        uint32 id = verifier.probe{value: amountIn}(key, true, amountIn, "");

        assertEq(uint8(verifier.realPath(id)), uint8(ProbeVerifier.RealPath.ROUTER), "native input uses the router");
        assertEq(router.balance, 2 ether, "refund preserves the router's existing balance");
        assertGt(PROBER.balance, 0, "partial fill refunds unspent native input");
        assertEq(amountIn - PROBER.balance, address(MANAGER).balance - managerBalance, "caller pays only settled input");
        assertEq(key.currency1.balanceOf(PROBER), verifier.deliveredOut(id), "caller receives routed output");
    }

    function test_outputTransferFeeDoesNotSlashHonestHook() external {
        vm.etch(Currency.unwrap(currency1), address(new TransferFeeToken()).code);
        PoolKey memory key = _mockPool(0, false, false);
        _bond(key, 0);

        uint256 beforeBalance = currency1.balanceOf(PROBER);
        uint256 beforeReward = PROBER.balance;
        (Verdict memory verdict,) = _probe(key);

        uint128 delivered = verifier.deliveredOut(verdict.probeId);
        assertEq(delivered, currency1.balanceOf(PROBER) - beforeBalance, "delivery records the balance change");
        assertEq(delivered, verdict.actualOut - verdict.actualOut / 100, "delivery reflects the 1% transfer fee");
        assertLt(delivered, verdict.actualOut, "delivery is below the PoolManager output");
        assertEq(verdict.actualOut, verdict.coreOut, "PoolManager output matches the hookless replay");
        assertEq(verdict.routerOut, verdict.actualOut, "router reports PoolManager output");
        assertEq(verdict.takeBps, 0, "transfer fee is outside the measured hook take");
        assertEq(verdict.flags, 0, "transfer fee triggers no verdict flags");
        (,,,, uint256 amount) = bond.bonds(verdict.poolId);
        assertEq(amount, 1 ether, "honest hook keeps its pool bond");
        assertEq(PROBER.balance, beforeReward, "prober receives no slash reward");
    }

    function test_routerRefusalAloneDoesNotSlash() external {
        address hook = _install(address(new MockAfterSwap(verifier, 0, false, true, false)).code);
        PoolKey memory key = _initPool(hook);
        _bond(key, 0);

        uint256 beforeReward = PROBER.balance;
        vm.prank(PROBER);
        uint32 id = verifier.probe(key, true, AMOUNT, "");
        Verdict memory verdict = verifier.latest(hook);

        assertEq(verifier.pathFailures(id), verifier.ROUTER_REFUSED(), "only the UniversalRouter path refused");
        assertEq(verdict.flags, FLAG_SENDER_DISCRIMINATION, "sender refusal is flagged");
        assertEq(verdict.freshOut, verdict.actualOut, "fresh path still executes normally");
        (,,,, uint256 amount) = bond.bonds(verdict.poolId);
        assertEq(amount, 1 ether, "refusal leaves the pool bond intact");
        assertEq(PROBER.balance, beforeReward, "refusal earns no slash reward");
    }

    function test_slashOnlyAffectsVerdictPool() external {
        PoolKey memory poolA = _mockPool(100, false, false);
        PoolKey memory poolB = PoolKey(poolA.currency0, poolA.currency1, 3_000, poolA.tickSpacing, poolA.hooks);
        _initPool(poolB);

        bytes32 idA = PoolId.unwrap(poolA.toId());
        bytes32 idB = PoolId.unwrap(poolB.toId());
        _bond(poolA, 0);
        _bond(poolB, 50);
        uint256 beforeReward = PROBER.balance;
        (Verdict memory verdict,) = _probe(poolB);

        assertEq(verdict.poolId, idB, "verdict identifies pool B");
        assertEq(verdict.flags, FLAG_TAKE_OVER_CORE | FLAG_EXCEEDS_DECLARED, "pool B exceeds its declaration");
        (address hookA,, uint16 declaredA,, uint256 amountA) = bond.bonds(idA);
        assertEq(hookA, address(poolB.hooks), "both pools share a hook");
        assertEq(declaredA, 0, "pool A retains its own declaration");
        assertEq(amountA, 1 ether, "pool A keeps its bond");
        (,,,, uint256 amountB) = bond.bonds(idB);
        assertEq(amountB, 0, "pool B bond is slashed");
        assertEq(PROBER.balance - beforeReward, 1 ether, "only pool B pays the slash reward");
    }

    function test_slashRewardCanBeClaimedWhenProberRejectsEth() external {
        PoolKey memory key = _mockPool(100, false, false);
        _bond(key, 50);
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
        PoolKey memory key = PoolKey(currency0, currency1, 500, 10, IHooks(address(0x1234)));
        bytes32 poolId = PoolId.unwrap(key.toId());
        _bond(key, 100);
        vm.expectRevert(HookBond.Unauthorized.selector);
        bond.slash(poolId, 1);
        vm.startPrank(BONDER);
        vm.expectRevert(HookBond.WithdrawalUnavailable.selector);
        bond.withdraw(poolId, payable(BONDER));
        bond.requestWithdrawal(poolId);
        vm.expectRevert(HookBond.WithdrawalUnavailable.selector);
        bond.withdraw(poolId, payable(BONDER));
        vm.warp(block.timestamp + bond.WITHDRAWAL_DELAY());
        bond.withdraw(poolId, payable(BONDER));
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
        assertEq(
            key.currency1.balanceOf(PROBER) - beforeBalance,
            verifier.deliveredOut(id),
            "record matches delivered output"
        );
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
        assertEq(PROBER.balance - beforeBalance, verifier.deliveredOut(id), "prober received native output");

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
        vm.expectRevert(
            abi.encodeWithSelector(
                ProbeVerifier.BothSwapPathsFailed.selector,
                expected,
                abi.encodeWithSelector(RouterProbe.InvalidObservation.selector)
            )
        );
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

    function _bond(PoolKey memory key, uint16 declaredTakeBps) private {
        vm.deal(BONDER, 1 ether);
        vm.prank(BONDER);
        bond.postBond{value: 1 ether}(key, declaredTakeBps);
    }

    function _mockPool(uint16 feeBps, bool discriminate, bool refuse) private returns (PoolKey memory) {
        return _initPool(_install(address(new MockAfterSwap(verifier, feeBps, discriminate, refuse, refuse)).code));
    }

    function _routerOnlyHook() private returns (address hook) {
        hook = address(uint160(0x10000) | Hooks.BEFORE_SWAP_FLAG);
        vm.etch(hook, address(new RouterOnlyHook(verifier)).code);
    }

    function _install(bytes memory code) private returns (address hook) {
        hook = address(uint160(0x10000) | HOOK_FLAGS);
        vm.etch(hook, code);
    }

    function _initPool(address hook) private returns (PoolKey memory key) {
        key = PoolKey(currency0, currency1, 500, 10, IHooks(hook));
        _initPool(key);
    }

    function _initPool(PoolKey memory key) private {
        MANAGER.initialize(key, uint160(1) << 96);
        ModifyLiquidityParams[] memory positions = new ModifyLiquidityParams[](1);
        positions[0] = ModifyLiquidityParams(-1_000, 1_000, 1e24, bytes32(0));
        locker.addPositions(key, positions);
    }
}
