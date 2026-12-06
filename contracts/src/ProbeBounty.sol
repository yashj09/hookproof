// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IProbeVerdicts} from "./IProbeVerdicts.sol";
import {Verdict} from "./Verdict.sol";

contract ProbeBounty {
    uint256 public constant WITHDRAW_DELAY_BLOCKS = 18_000;

    struct Bounty {
        address poster;
        uint96 amount;
        uint64 postedBlock;
        bool open;
    }

    struct Earnings {
        uint256 totalWei;
        uint32 claims;
    }

    IProbeVerdicts public immutable verifier;
    uint256 public bountyCount;
    mapping(uint256 id => Bounty) public bounties;
    mapping(uint256 id => bytes32) public poolOf;
    mapping(address agent => Earnings) public earned;
    mapping(address recipient => uint256) public pendingRewards;

    error InvalidAmount();
    error BountyClosed();
    error IneligibleVerdict();
    error Unauthorized();
    error WithdrawalUnavailable();
    error TransferFailed();

    event Posted(uint256 indexed bountyId, bytes32 indexed poolId, address indexed poster, uint256 amount);
    event Claimed(uint256 indexed bountyId, uint32 indexed probeId, address indexed prober, uint256 amount);
    event Withdrawn(uint256 indexed bountyId, address indexed poster, uint256 amount);

    constructor(IProbeVerdicts verifier_) {
        verifier = verifier_;
    }

    function post(bytes32 poolId) external payable returns (uint256 bountyId) {
        if (msg.value == 0 || msg.value > type(uint96).max) revert InvalidAmount();
        bountyId = bountyCount++;
        bounties[bountyId] = Bounty(msg.sender, uint96(msg.value), uint64(block.number), true);
        poolOf[bountyId] = poolId;
        emit Posted(bountyId, poolId, msg.sender, msg.value);
    }

    function claim(uint256 bountyId, address hook, uint256 verdictIndex) external {
        Bounty storage bounty = bounties[bountyId];
        if (!bounty.open) revert BountyClosed();
        Verdict memory verdict = verifier.verdicts(hook, verdictIndex);
        if (verdict.poolId != poolOf[bountyId] || verdict.blockNumber <= bounty.postedBlock) {
            revert IneligibleVerdict();
        }

        address prober = verifier.proberOf(verdict.probeId);
        uint256 amount = bounty.amount;
        bounty.open = false;
        Earnings storage earnings = earned[prober];
        earnings.totalWei += amount;
        ++earnings.claims;
        emit Claimed(bountyId, verdict.probeId, prober, amount);
        _payOrCredit(prober, amount);
    }

    function withdraw(uint256 bountyId) external {
        Bounty storage bounty = bounties[bountyId];
        if (!bounty.open) revert BountyClosed();
        if (msg.sender != bounty.poster) revert Unauthorized();
        if (block.number < uint256(bounty.postedBlock) + WITHDRAW_DELAY_BLOCKS) revert WithdrawalUnavailable();

        bounty.open = false;
        uint256 amount = bounty.amount;
        emit Withdrawn(bountyId, msg.sender, amount);
        _payOrCredit(msg.sender, amount);
    }

    function claimReward(address payable recipient) external {
        uint256 amount = pendingRewards[msg.sender];
        if (amount == 0) revert WithdrawalUnavailable();
        delete pendingRewards[msg.sender];
        (bool paid,) = recipient.call{value: amount}("");
        if (!paid) revert TransferFailed();
    }

    function _payOrCredit(address recipient, uint256 amount) private {
        // Bound recipient gas and discard return data so an uncooperative recipient can be credited.
        bool paid;
        assembly ("memory-safe") {
            paid := call(30000, recipient, amount, 0, 0, 0, 0)
        }
        if (!paid) pendingRewards[recipient] += amount;
    }
}
