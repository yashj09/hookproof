// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

uint8 constant FLAG_SENDER_DISCRIMINATION = 1;
uint8 constant FLAG_QUOTE_MISMATCH = 2;
uint8 constant FLAG_TAKE_OVER_CORE = 4;
uint8 constant FLAG_EXCEEDS_DECLARED = 8;
uint16 constant TAKE_TOLERANCE_BPS = 1;
uint8 constant ROUTER_PATH_REFUSED = 2;
uint8 constant FRESH_PATH_REFUSED = 4;
uint8 constant SENDER_PATH_FAILURES = ROUTER_PATH_REFUSED | FRESH_PATH_REFUSED;

function isSlashable(uint8 flags, uint8 failures) pure returns (bool) {
    return flags & FLAG_EXCEEDS_DECLARED != 0
        || (flags & FLAG_SENDER_DISCRIMINATION != 0 && failures & SENDER_PATH_FAILURES == 0);
}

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

interface IVerdictRegistry {
    function latest(address hook) external view returns (Verdict memory);
    function proberOf(uint32 probeId) external view returns (address);
    function pathFailures(uint32 probeId) external view returns (uint8);
}
