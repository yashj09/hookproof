// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {Demo, DemoActions} from "../script/Demo.sol";
import {CheckedSwap} from "../src/CheckedSwap.sol";
import {IProbeVerdicts} from "../src/IProbeVerdicts.sol";
import {PredictionBook} from "../src/PredictionBook.sol";
import {ProbeBounty} from "../src/ProbeBounty.sol";
import {ProbeVerifier} from "../src/ProbeVerifier.sol";

contract RejectEth {
    receive() external payable {
        revert();
    }
}

contract AgenticForkTest is Test, DemoActions {
    uint256 private constant SEPOLIA_BLOCK = 68_165_000;
    uint256 private constant REWARD = 0.0005 ether;
    address private constant PROBER = address(0xD3170);
    address private constant POSTER = address(0xB0177);
    address private constant RELAYER = address(0x1E1A7);

    Demo private demo;
    ProbeBounty private bounty;
    PredictionBook private book;
    bool private usdIn;

    function setUp() external {
        string memory rpc = vm.envOr("BASE_SEPOLIA_RPC_URL", string("https://sepolia.base.org"));
        vm.createSelectFork(rpc, SEPOLIA_BLOCK);
        assertEq(block.chainid, 84532, "fork is Base Sepolia");

        vm.deal(PROBER, 1 ether);
        vm.deal(POSTER, 1 ether);
        vm.startPrank(PROBER);
        ProbeVerifier verifier = new ProbeVerifier();
        demo = _setup(verifier, new CheckedSwap(verifier.POOL_MANAGER(), verifier));
        vm.stopPrank();

        IProbeVerdicts registry = IProbeVerdicts(address(verifier));
        bounty = new ProbeBounty(registry);
        book = new PredictionBook(registry);
        usdIn = demo.usd < demo.tkn;
    }

    function test_freshVerdictPaysProberOnRelayedClaim() external {
        uint256 id = _post(demo.honest);
        assertEq(bounty.bountyCount(), 1, "post increments bounty count");
        assertEq(bounty.poolOf(id), _poolId(demo, demo.honest), "bounty identifies the posted pool");
        vm.roll(block.number + 1);
        _measure(demo.honest);

        uint256 proberBefore = PROBER.balance;
        uint256 relayerBefore = RELAYER.balance;
        vm.prank(RELAYER);
        bounty.claim(id, demo.honest, 0);
        assertEq(PROBER.balance - proberBefore, REWARD, "the recorded prober received the reward");
        assertEq(RELAYER.balance, relayerBefore, "the relayer received no reward");
        (uint256 totalWei, uint32 claims) = bounty.earned(PROBER);
        assertEq(totalWei, REWARD, "earnings track the payout");
        assertEq(claims, 1, "earnings count the claim");

        vm.expectRevert(ProbeBounty.BountyClosed.selector);
        bounty.claim(id, demo.honest, 0);
    }

    function test_verdictBeforePostCannotClaim() external {
        _measure(demo.honest);
        vm.roll(block.number + 1);
        uint256 id = _post(demo.honest);

        vm.expectRevert(ProbeBounty.IneligibleVerdict.selector);
        bounty.claim(id, demo.honest, 0);
    }

    function test_verdictInPostingBlockCannotClaim() external {
        uint256 id = _post(demo.honest);
        _measure(demo.honest);

        vm.expectRevert(ProbeBounty.IneligibleVerdict.selector);
        bounty.claim(id, demo.honest, 0);
    }

    function test_freshVerdictOfWrongPoolCannotClaim() external {
        uint256 id = _post(demo.honest);
        vm.roll(block.number + 1);
        _measure(demo.routerOnly);

        vm.expectRevert(ProbeBounty.IneligibleVerdict.selector);
        bounty.claim(id, demo.routerOnly, 0);
    }

    function test_onlyPosterCanWithdrawAtDelay() external {
        uint256 delay = bounty.WITHDRAW_DELAY_BLOCKS();
        uint256 id = _post(demo.honest);
        uint256 unlock = block.number + delay;
        vm.roll(unlock - 1);
        vm.prank(POSTER);
        vm.expectRevert(ProbeBounty.WithdrawalUnavailable.selector);
        bounty.withdraw(id);

        vm.roll(unlock);
        vm.prank(RELAYER);
        vm.expectRevert(ProbeBounty.Unauthorized.selector);
        bounty.withdraw(id);

        uint256 balanceBefore = POSTER.balance;
        vm.prank(POSTER);
        bounty.withdraw(id);
        assertEq(POSTER.balance - balanceBefore, REWARD, "poster reclaimed the whole bounty");

        vm.prank(POSTER);
        vm.expectRevert(ProbeBounty.BountyClosed.selector);
        bounty.withdraw(id);
    }

    function test_rejectedPayoutCanBePulledToAnotherAddress() external {
        vm.etch(PROBER, type(RejectEth).runtimeCode);
        uint256 id = _post(demo.honest);
        vm.roll(block.number + 1);
        _measure(demo.honest);
        bounty.claim(id, demo.honest, 0);

        assertEq(bounty.pendingRewards(PROBER), REWARD, "rejected ETH is credited to the prober");
        assertEq(address(bounty).balance, REWARD, "credited ETH remains in escrow");

        vm.prank(PROBER);
        vm.expectRevert(ProbeBounty.TransferFailed.selector);
        bounty.claimReward(payable(PROBER));
        assertEq(bounty.pendingRewards(PROBER), REWARD, "failed pull preserves the credit");

        uint256 balanceBefore = RELAYER.balance;
        vm.prank(PROBER);
        bounty.claimReward(payable(RELAYER));
        assertEq(RELAYER.balance - balanceBefore, REWARD, "prober can withdraw to a different recipient");
        assertEq(bounty.pendingRewards(PROBER), 0, "successful pull clears the credit");
    }

    function test_scoresLatestCommitAndAccumulatesAbsoluteErrors() external {
        bytes32 poolId = _poolId(demo, demo.feeTaker);
        vm.startPrank(PROBER);
        book.commit(poolId, usdIn, 100);
        book.commit(poolId, usdIn, 305);
        vm.stopPrank();

        vm.roll(block.number + 1);
        _measure(demo.feeTaker);
        vm.prank(RELAYER);
        assertEq(book.score(demo.feeTaker, 0), 5, "relayed score uses the overwritten 305 bps commit");

        vm.expectRevert(PredictionBook.AlreadyScored.selector);
        book.score(demo.feeTaker, 0);

        vm.prank(PROBER);
        book.commit(poolId, usdIn, 290);
        vm.roll(vm.getBlockNumber() + 1);
        _measure(demo.feeTaker);
        assertEq(book.score(demo.feeTaker, 1), 10, "underprediction also gives an absolute error");

        (uint32 scored, uint64 totalErrorBps, uint32 within5) = book.stats(PROBER);
        assertEq(scored, 2, "the prober has two scored predictions");
        assertEq(totalErrorBps, 15, "stats accumulate both absolute errors");
        assertEq(within5, 1, "five bps counts as within the threshold, ten does not");
        (uint32 relayed,,) = book.stats(RELAYER);
        assertEq(relayed, 0, "scores are attributed to the prober");
    }

    function test_missingSameBlockAndLateCommitCannotScore() external {
        _measure(demo.honest);
        vm.expectRevert(PredictionBook.NoEarlierCommit.selector);
        book.score(demo.honest, 0);

        bytes32 poolId = _poolId(demo, demo.honest);
        vm.prank(PROBER);
        book.commit(poolId, usdIn, 0);
        _measure(demo.honest);
        vm.expectRevert(PredictionBook.NoEarlierCommit.selector);
        book.score(demo.honest, 1);

        vm.roll(block.number + 1);
        vm.prank(PROBER);
        book.commit(poolId, usdIn, 0);
        vm.expectRevert(PredictionBook.NoEarlierCommit.selector);
        book.score(demo.honest, 0);
    }

    function test_anotherAgentPoolOrDirectionCannotSupplyTheCommit() external {
        bytes32 poolId = _poolId(demo, demo.honest);
        vm.prank(RELAYER);
        book.commit(poolId, usdIn, 0);
        vm.startPrank(PROBER);
        book.commit(poolId, !usdIn, 0);
        book.commit(_poolId(demo, demo.feeTaker), usdIn, 0);
        vm.stopPrank();

        vm.roll(block.number + 1);
        _measure(demo.honest);
        vm.expectRevert(PredictionBook.NoEarlierCommit.selector);
        book.score(demo.honest, 0);
    }

    function test_successfulScoreConsumesCommit() external {
        vm.prank(PROBER);
        book.commit(_poolId(demo, demo.honest), usdIn, 0);
        vm.roll(block.number + 1);
        _measure(demo.honest);
        assertEq(book.score(demo.honest, 0), 0, "zero bps is a valid prediction");

        _measure(demo.honest);
        vm.expectRevert(PredictionBook.NoEarlierCommit.selector);
        book.score(demo.honest, 1);
    }

    function _post(address hook) private returns (uint256) {
        bytes32 poolId = _poolId(demo, hook);
        vm.prank(POSTER);
        return bounty.post{value: REWARD}(poolId);
    }

    function _measure(address hook) private {
        Demo memory fixture = demo;
        vm.prank(PROBER);
        fixture.verifier.probe{gas: PROBE_GAS}(_key(fixture, hook), usdIn, PROBE_AMOUNT, "");
    }
}
