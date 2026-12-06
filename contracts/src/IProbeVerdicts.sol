// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Verdict} from "./Verdict.sol";

interface IProbeVerdicts {
    function verdicts(address hook, uint256 index) external view returns (Verdict memory);
    function proberOf(uint32 probeId) external view returns (address);
}
