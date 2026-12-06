// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

contract AgentStatsStub {
    event BondSlashed(bytes32 indexed poolId, uint32 indexed probeId, address indexed prober, uint256 amount);

    address private immutable agent;

    constructor(address slashOnly) {
        agent = msg.sender;
        emit BondSlashed(bytes32(0), 1, msg.sender, 1);
        emit BondSlashed(bytes32(0), 2, slashOnly, 1);
    }

    function earned(address prober) external view returns (uint256, uint32) {
        if (prober == agent) return (3 ether, 2);
        return (0, 0);
    }

    function stats(address prober) external view returns (uint32, uint64, uint32) {
        if (prober == agent) return (2, 15, 1);
        return (0, 0, 0);
    }
}
