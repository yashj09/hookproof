// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {
    IVerdictRegistry,
    Verdict,
    FLAG_SENDER_DISCRIMINATION,
    FLAG_EXCEEDS_DECLARED,
    TAKE_TOLERANCE_BPS
} from "./Verdict.sol";

contract HookBond {
    uint256 public constant WITHDRAWAL_DELAY = 3 days;

    struct Bond {
        address bonder;
        uint16 declaredTakeBps;
        uint64 withdrawAfter;
        uint256 amount;
    }

    IVerdictRegistry public immutable verifier;
    mapping(address hook => Bond) public bonds;
    mapping(address prober => uint256) public pendingRewards;

    error InvalidBond();
    error Unauthorized();
    error WithdrawalUnavailable();
    error UnprovenSlash();

    event BondPosted(address indexed hook, address indexed bonder, uint256 amount, uint16 declaredTakeBps);
    event WithdrawalRequested(address indexed hook, uint64 withdrawAfter);
    event BondWithdrawn(address indexed hook, uint256 amount);
    event BondSlashed(address indexed hook, uint32 indexed probeId, address indexed prober, uint256 amount);

    constructor(IVerdictRegistry verifier_) {
        verifier = verifier_;
    }

    function postBond(address hook, uint16 declaredTakeBps) external payable {
        if (hook == address(0) || msg.value == 0 || declaredTakeBps > 10_000 || bonds[hook].amount != 0) {
            revert InvalidBond();
        }
        bonds[hook] = Bond(msg.sender, declaredTakeBps, 0, msg.value);
        emit BondPosted(hook, msg.sender, msg.value, declaredTakeBps);
    }

    function requestWithdrawal(address hook) external {
        Bond storage bond = bonds[hook];
        if (msg.sender != bond.bonder) revert Unauthorized();
        if (bond.withdrawAfter != 0) revert WithdrawalUnavailable();
        bond.withdrawAfter = uint64(block.timestamp + WITHDRAWAL_DELAY);
        emit WithdrawalRequested(hook, bond.withdrawAfter);
    }

    function withdraw(address hook, address payable recipient) external {
        Bond memory bond = bonds[hook];
        if (msg.sender != bond.bonder) revert Unauthorized();
        if (bond.withdrawAfter == 0 || block.timestamp < bond.withdrawAfter) revert WithdrawalUnavailable();
        delete bonds[hook];
        emit BondWithdrawn(hook, bond.amount);
        Currency.wrap(address(0)).transfer(recipient, bond.amount);
    }

    function exceedsDeclared(address hook, uint16 takeBps) external view returns (bool) {
        Bond storage bond = bonds[hook];
        return bond.amount != 0 && takeBps > uint256(bond.declaredTakeBps) + TAKE_TOLERANCE_BPS;
    }

    function slash(address hook, uint32 probeId) external {
        if (msg.sender != address(verifier)) revert Unauthorized();
        uint256 amount = bonds[hook].amount;
        if (amount == 0) return;

        Verdict memory verdict = verifier.latest(hook);
        uint8 slashFlags = FLAG_SENDER_DISCRIMINATION | FLAG_EXCEEDS_DECLARED;
        if (verdict.probeId != probeId || (verdict.flags & slashFlags) == 0) revert UnprovenSlash();

        address prober = verifier.proberOf(probeId);
        delete bonds[hook];
        emit BondSlashed(hook, probeId, prober, amount);
        bool paid;
        assembly ("memory-safe") {
            paid := call(30000, prober, amount, 0, 0, 0, 0)
        }
        if (!paid) pendingRewards[prober] += amount;
    }

    function claimReward(address payable recipient) external {
        uint256 amount = pendingRewards[msg.sender];
        if (amount == 0) revert WithdrawalUnavailable();
        delete pendingRewards[msg.sender];
        Currency.wrap(address(0)).transfer(recipient, amount);
    }
}
