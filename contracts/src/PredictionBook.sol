// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IProbeVerdicts} from "./IProbeVerdicts.sol";
import {Verdict} from "./Verdict.sol";

contract PredictionBook {
    struct Prediction {
        uint64 committedBlock;
        uint16 predictedBps;
        bool open;
    }

    struct Stats {
        uint32 scored;
        uint64 totalErrorBps;
        uint32 exactWithin5Bps;
    }

    IProbeVerdicts public immutable verifier;
    mapping(address agent => mapping(bytes32 poolId => mapping(bool zeroForOne => Prediction))) private predictions;
    mapping(address agent => Stats) public stats;
    mapping(uint32 probeId => bool) private scoredVerdicts;

    error NoEarlierCommit();
    error AlreadyScored();

    event Committed(address indexed agent, bytes32 indexed poolId, bool zeroForOne, uint16 predictedBps);
    event Scored(
        address indexed agent, uint32 indexed probeId, uint16 predictedBps, uint16 measuredBps, uint16 errorBps
    );

    constructor(IProbeVerdicts verifier_) {
        verifier = verifier_;
    }

    function commit(bytes32 poolId, bool zeroForOne, uint16 predictedBps) external {
        predictions[msg.sender][poolId][zeroForOne] = Prediction(uint64(block.number), predictedBps, true);
        emit Committed(msg.sender, poolId, zeroForOne, predictedBps);
    }

    function score(address hook, uint256 verdictIndex) external returns (uint16 errorBps) {
        Verdict memory verdict = verifier.verdicts(hook, verdictIndex);
        if (scoredVerdicts[verdict.probeId]) revert AlreadyScored();

        address agent = verifier.proberOf(verdict.probeId);
        Prediction memory prediction = predictions[agent][verdict.poolId][verdict.zeroForOne];
        if (!prediction.open || prediction.committedBlock >= verdict.blockNumber) revert NoEarlierCommit();
        delete predictions[agent][verdict.poolId][verdict.zeroForOne];
        scoredVerdicts[verdict.probeId] = true;

        uint16 predicted = prediction.predictedBps;
        uint16 measured = verdict.takeBps;
        errorBps = predicted >= measured ? predicted - measured : measured - predicted;
        Stats storage agentStats = stats[agent];
        ++agentStats.scored;
        agentStats.totalErrorBps += errorBps;
        if (errorBps <= 5) ++agentStats.exactWithin5Bps;
        emit Scored(agent, verdict.probeId, predicted, measured, errorBps);
    }
}
