// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IVerdictRegistry, Verdict, TAKE_TOLERANCE_BPS, isSlashable} from "./Verdict.sol";

contract HookBond {
    uint256 public constant WITHDRAWAL_DELAY = 3 days;

    struct Bond {
        address hook;
        address bonder;
        uint16 declaredTakeBps;
        uint64 withdrawAfter;
        uint256 amount;
    }

    IVerdictRegistry public immutable verifier;
    mapping(bytes32 poolId => Bond) public bonds;
    mapping(address prober => uint256) public pendingRewards;

    error InvalidBond();
    error Unauthorized();
    error WithdrawalUnavailable();
    error UnprovenSlash();

    event BondPosted(
        bytes32 indexed poolId, address indexed hook, address indexed bonder, uint256 amount, uint16 declaredTakeBps
    );
    event WithdrawalRequested(bytes32 indexed poolId, uint64 withdrawAfter);
    event BondWithdrawn(bytes32 indexed poolId, uint256 amount);
    event BondSlashed(bytes32 indexed poolId, uint32 indexed probeId, address indexed prober, uint256 amount);

    constructor(IVerdictRegistry verifier_) {
        verifier = verifier_;
    }

    function postBond(PoolKey calldata key, uint16 declaredTakeBps) external payable {
        bytes32 poolId = PoolId.unwrap(key.toId());
        address hook = address(key.hooks);
        if (hook == address(0) || msg.value == 0 || declaredTakeBps > 10_000 || bonds[poolId].amount != 0) {
            revert InvalidBond();
        }
        bonds[poolId] = Bond(hook, msg.sender, declaredTakeBps, 0, msg.value);
        emit BondPosted(poolId, hook, msg.sender, msg.value, declaredTakeBps);
    }

    function requestWithdrawal(bytes32 poolId) external {
        Bond storage bond = bonds[poolId];
        if (msg.sender != bond.bonder) revert Unauthorized();
        if (bond.withdrawAfter != 0) revert WithdrawalUnavailable();
        bond.withdrawAfter = uint64(block.timestamp + WITHDRAWAL_DELAY);
        emit WithdrawalRequested(poolId, bond.withdrawAfter);
    }

    function withdraw(bytes32 poolId, address payable recipient) external {
        Bond memory bond = bonds[poolId];
        if (msg.sender != bond.bonder) revert Unauthorized();
        if (bond.withdrawAfter == 0 || block.timestamp < bond.withdrawAfter) revert WithdrawalUnavailable();
        delete bonds[poolId];
        emit BondWithdrawn(poolId, bond.amount);
        Currency.wrap(address(0)).transfer(recipient, bond.amount);
    }

    function exceedsDeclared(bytes32 poolId, uint16 takeBps) external view returns (bool) {
        Bond storage bond = bonds[poolId];
        return bond.amount != 0 && takeBps > uint256(bond.declaredTakeBps) + TAKE_TOLERANCE_BPS;
    }

    function slash(bytes32 poolId, uint32 probeId) external {
        if (msg.sender != address(verifier)) revert Unauthorized();
        Bond memory bond = bonds[poolId];
        uint256 amount = bond.amount;
        if (amount == 0) return;

        Verdict memory verdict = verifier.latest(bond.hook);
        if (verdict.probeId != probeId || verdict.poolId != poolId) revert UnprovenSlash();
        if (!isSlashable(verdict.flags, verifier.pathFailures(probeId))) revert UnprovenSlash();

        address prober = verifier.proberOf(probeId);
        delete bonds[poolId];
        emit BondSlashed(poolId, probeId, prober, amount);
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
