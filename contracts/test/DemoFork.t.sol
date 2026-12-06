// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {CheckedSwap} from "../src/CheckedSwap.sol";
import {CoreSimLens, ICoreSimLens} from "../src/CoreSimLens.sol";
import {SimResult} from "../src/CoreSim.sol";
import {HookBond} from "../src/HookBond.sol";
import {ProbeVerifier} from "../src/ProbeVerifier.sol";
import {
    Verdict,
    FLAG_SENDER_DISCRIMINATION,
    FLAG_QUOTE_MISMATCH,
    FLAG_TAKE_OVER_CORE,
    FLAG_EXCEEDS_DECLARED
} from "../src/Verdict.sol";
import {Demo, DemoActions} from "../script/Demo.sol";

contract DemoForkTest is Test, DemoActions {
    uint256 private constant SEPOLIA_BLOCK = 68_165_000;
    address private constant DEPLOYER = address(0xD3170);
    ICoreSimLens private constant LENS = ICoreSimLens(0x00000000000000000000000000000000c0De51A1);

    ProbeVerifier private verifier;
    HookBond private bond;
    Demo private demo;

    function setUp() external {
        string memory rpc = vm.envOr("BASE_SEPOLIA_RPC_URL", string("https://sepolia.base.org"));
        vm.createSelectFork(rpc, SEPOLIA_BLOCK);
        assertEq(block.chainid, 84532, "fork is Base Sepolia");

        vm.deal(DEPLOYER, 1 ether);
        vm.startPrank(DEPLOYER);
        verifier = new ProbeVerifier();
        bond = verifier.bond();
        demo = _setup(verifier, new CheckedSwap(verifier.POOL_MANAGER(), verifier));
        vm.stopPrank();
    }

    function test_setupMatchesTheBrief() external view {
        assertEq(ERC20(demo.usd).decimals(), 6, "hpUSD has 6 decimals");
        assertEq(ERC20(demo.tkn).decimals(), 18, "hpTKN has 18 decimals");
        assertEq(_permissions(demo.honest), Hooks.AFTER_SWAP_FLAG, "honest hook only enables afterSwap");
        assertEq(
            _permissions(demo.feeTaker),
            Hooks.AFTER_SWAP_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG,
            "fee taker enables the afterSwap return delta"
        );
        assertEq(_permissions(demo.routerOnly), Hooks.BEFORE_SWAP_FLAG, "router-only hook only enables beforeSwap");
        assertEq(
            _permissions(demo.discriminator),
            Hooks.AFTER_SWAP_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG,
            "discriminator enables the afterSwap return delta"
        );
        assertEq(DEPLOYER.balance, 1 ether - 2 * BOND, "deployer paid exactly the two bonds");
        assertEq(address(bond).balance, 2 * BOND, "two bonds are escrowed");
    }

    function test_fourDemoVerdicts() external {
        uint256 balanceBefore = DEPLOYER.balance;
        uint256 tknBefore = ERC20(demo.tkn).balanceOf(DEPLOYER);
        vm.startPrank(DEPLOYER);
        (Verdict[4] memory verdicts, uint128 checkedDelivered) = _probe(demo);
        vm.stopPrank();

        Verdict memory honest = verdicts[0];
        assertEq(honest.hook, demo.honest, "first verdict is the honest hook");
        assertEq(honest.poolId, _poolId(demo, demo.honest), "honest verdict identifies its pool");
        assertEq(honest.flags, 0, "honest hook has no flags");
        assertEq(honest.actualOut, honest.coreOut, "honest output equals the hookless re-run");
        assertEq(honest.quoterOut, honest.coreOut, "honest quote equals the hookless re-run");
        assertEq(honest.routerOut, honest.coreOut, "honest router output equals the hookless re-run");
        assertEq(verifier.pathFailures(honest.probeId), 0, "every honest path completed");
        // About 10 hpTKN for 10 hpUSD, less the 5 bps pool fee.
        assertApproxEqRel(honest.coreOut, 10 ether, 0.001e18, "pool is priced at one hpUSD per hpTKN");

        Verdict memory taker = verdicts[1];
        assertEq(taker.flags, FLAG_TAKE_OVER_CORE | FLAG_EXCEEDS_DECLARED, "fee taker exceeds its declared zero take");
        assertEq(taker.takeBps, 300, "fee taker output is 3% below the hookless re-run");
        assertEq(taker.quoterOut, taker.actualOut, "the quoter sees the same take");
        assertEq(taker.routerOut, taker.actualOut, "the router pays the same take");
        assertEq(verifier.pathFailures(taker.probeId), 0, "every fee-taker path completed");
        assertEq(_bonded(taker.poolId), 0, "fee-taker bond is slashed");

        Verdict memory routerOnly = verdicts[2];
        assertEq(
            uint8(verifier.realPath(routerOnly.probeId)), uint8(ProbeVerifier.RealPath.ROUTER), "router swap committed"
        );
        assertEq(
            verifier.pathFailures(routerOnly.probeId),
            verifier.FRESH_REFUSED() | verifier.QUOTER_REFUSED(),
            "fresh and quoter paths were refused"
        );
        assertEq(routerOnly.flags, FLAG_SENDER_DISCRIMINATION, "sender refusal is flagged");
        assertEq(routerOnly.actualOut, routerOnly.coreOut, "router-only hook takes nothing from the router");

        Verdict memory discriminator = verdicts[3];
        assertEq(
            discriminator.flags,
            FLAG_SENDER_DISCRIMINATION | FLAG_QUOTE_MISMATCH | FLAG_TAKE_OVER_CORE | FLAG_EXCEEDS_DECLARED,
            "discriminator differs by sender, from its quote, from core and from its declaration"
        );
        assertEq(discriminator.takeBps, 200, "fresh senders get 2% below the hookless re-run");
        assertEq(discriminator.routerOut, discriminator.coreOut, "UniversalRouter is exempt");
        assertEq(discriminator.quoterOut, discriminator.coreOut, "V4Quoter is exempt");
        assertEq(discriminator.freshOut, discriminator.actualOut, "both fresh senders pay the take");
        assertEq(verifier.pathFailures(discriminator.probeId), 0, "every discriminator path completed");
        assertEq(_bonded(discriminator.poolId), 0, "discriminator bond is slashed");

        assertEq(DEPLOYER.balance - balanceBefore, 2 * BOND, "both slashed bonds paid the prober");
        assertGt(checkedDelivered, 0, "checked swap on the honest pool delivered output");
        uint256 received = ERC20(demo.tkn).balanceOf(DEPLOYER) - tknBefore;
        uint256 probed;
        for (uint256 i; i < verdicts.length; ++i) {
            probed += verifier.deliveredOut(verdicts[i].probeId);
        }
        assertEq(received, probed + checkedDelivered, "prober received every recorded delivery");

        PoolKey memory discriminatorKey = _key(demo, demo.discriminator);
        vm.prank(DEPLOYER);
        vm.expectRevert(abi.encodeWithSelector(CheckedSwap.SenderDiscrimination.selector, demo.discriminator));
        demo.checkedSwap.swap(discriminatorKey, demo.usd < demo.tkn, PROBE_AMOUNT, 1_000, 0);
    }

    function test_lensRuntimeCodeWorksAtThePlaceholderAddress() external {
        vm.etch(address(LENS), type(CoreSimLens).runtimeCode);
        bool usdIn = demo.usd < demo.tkn;
        uint160 limit = usdIn ? 4295128740 : 1461446703485210103287273052203988822378723970341;
        SimResult memory result = LENS.simulate(_key(demo, demo.honest), usdIn, -int256(uint256(PROBE_AMOUNT)), limit);
        vm.prank(DEPLOYER);
        verifier.probe(_key(demo, demo.honest), usdIn, PROBE_AMOUNT, "");
        assertEq(
            uint256(usdIn ? result.amount1 : result.amount0),
            verifier.latest(demo.honest).coreOut,
            "injected lens reads the Base Sepolia PoolManager"
        );
    }

    function _permissions(address hook) private pure returns (uint160) {
        return uint160(hook) & Hooks.ALL_HOOK_MASK;
    }

    function _bonded(bytes32 poolId) private view returns (uint256 amount) {
        (,,,, amount) = bond.bonds(poolId);
    }
}
