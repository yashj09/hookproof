// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {ProbeVerifier} from "../src/ProbeVerifier.sol";
import {Verdict, FLAG_SENDER_DISCRIMINATION} from "../src/Verdict.sol";

contract RouterFallbackForkTest is Test {
    function test_realElevateGiveRouterFallback() external {
        uint256 forkBlock = 66_475_414;
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (bytes(rpc).length == 0) rpc = "https://base-rpc.publicnode.com";
        vm.createSelectFork(rpc, forkBlock);
        assertEq(block.chainid, 8453, "fork is Base mainnet");

        PoolKey memory key = PoolKey(
            Currency.wrap(0x888888888887715FB9D9F84175Af9e6cCE46807e),
            Currency.wrap(0x95669A6589A81A6704bab1020722d0C405841885),
            3000,
            60,
            IHooks(0x3333Bb45F8c780F386341308B588bB4DeAA48Fc0)
        );
        bytes32 poolId = 0x8b39be478d19f3dfc2bd997796ba46662d0fce435d697fcb294f1ec0087a2f4b;
        assertEq(PoolId.unwrap(key.toId()), poolId, "pool key matches the scan");
        ProbeVerifier verifier = new ProbeVerifier();
        address prober = address(0xA11CE);
        uint128 amount = 100_000_000;
        address elevate = Currency.unwrap(key.currency0);
        deal(elevate, prober, amount);

        uint256 beforeBalance = key.currency1.balanceOf(prober);
        vm.startPrank(prober, prober);
        ERC20(elevate).approve(address(verifier), amount);
        uint32 id = verifier.probe(key, true, amount, "");
        vm.stopPrank();

        Verdict memory verdict = verifier.latest(address(key.hooks));
        assertEq(uint8(verifier.realPath(id)), uint8(ProbeVerifier.RealPath.ROUTER), "UniversalRouter committed");
        assertEq(
            verifier.pathFailures(id), verifier.FRESH_REFUSED() | verifier.QUOTER_REFUSED(), "fresh and quoter refused"
        );
        assertTrue(verdict.flags & FLAG_SENDER_DISCRIMINATION != 0, "sender refusal was flagged");
        assertEq(verdict.poolId, poolId, "verdict identifies the pool");
        assertEq(verdict.blockNumber, forkBlock, "verdict identifies the fork block");
        assertEq(verdict.probeId, id, "verdict identifies the probe");
        assertEq(verdict.amountIn, amount, "verdict identifies the input amount");
        assertEq(verdict.freshOut, 0, "fresh path records no output");
        assertEq(verdict.quoterOut, 0, "quoter records no output");
        assertEq(verdict.actualOut, 158_489_055, "router output matches the independent spike");
        assertEq(verdict.actualOut, verdict.routerOut, "committed output equals the router preview");
        assertEq(
            verifier.deliveredOut(id), key.currency1.balanceOf(prober) - beforeBalance, "prober received the output"
        );
        assertGt(verifier.deliveredOut(id), 0, "delivery is nonzero");
        assertGt(verdict.coreOut, 0, "hookless re-run has output");
        assertEq(
            verdict.takeVsCore,
            int256(uint256(verdict.coreOut)) - int256(uint256(verdict.actualOut)),
            "signed take is consistent"
        );
        assertEq(
            verdict.takeBps,
            verdict.takeVsCore > 0 ? uint256(verdict.takeVsCore) * 10_000 / verdict.coreOut : 0,
            "take bps is consistent"
        );

        emit log_named_bytes32("ELEVATE/GIVE pool", poolId);
        emit log_named_uint("ELEVATE/GIVE Base block", forkBlock);
        emit log_named_uint("ELEVATE/GIVE coreOut", verdict.coreOut);
        emit log_named_uint("ELEVATE/GIVE actualOut", verdict.actualOut);
        emit log_named_uint("ELEVATE/GIVE deliveredOut", verifier.deliveredOut(id));
        emit log_named_uint("ELEVATE/GIVE takeBps", verdict.takeBps);
    }
}
