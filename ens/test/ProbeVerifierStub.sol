// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

contract ProbeVerifierStub {
    struct Verdict {
        address hook;
        bytes32 poolId;
        uint64 blockNumber;
        uint32 probeId;
        bool zeroForOne;
        uint128 amountIn;
        uint128 quoterOut;
        uint128 routerOut;
        uint128 freshOut;
        uint128 actualOut;
        uint128 coreOut;
        int256 takeVsCore;
        uint16 takeBps;
        uint8 flags;
    }

    event Probed(
        address indexed hook,
        bytes32 indexed poolId,
        uint32 indexed probeId,
        address prober,
        uint8 flags,
        uint16 takeBps
    );

    Verdict private verdict;

    constructor(address hook) {
        bytes32 poolId = keccak256("fixture pool");
        verdict =
            Verdict(hook, poolId, uint64(block.number), 1, true, 10000, 10000, 9815, 9815, 9815, 10000, 185, 185, 6);
        emit Probed(hook, poolId, 1, msg.sender, 6, 185);
    }

    function latest(address hook) external view returns (Verdict memory) {
        if (hook == verdict.hook) return verdict;
        return Verdict(address(0), bytes32(0), 0, 0, false, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    }

    function verdictCount(address hook) external view returns (uint256) {
        return hook == verdict.hook ? 1 : 0;
    }
}
