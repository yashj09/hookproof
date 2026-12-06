// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {Chains} from "../src/Chains.sol";
import {CheckedSwap} from "../src/CheckedSwap.sol";
import {CoreSimLens} from "../src/CoreSimLens.sol";
import {HookBond} from "../src/HookBond.sol";
import {ProbeVerifier} from "../src/ProbeVerifier.sol";

contract Deploy is Script {
    function run() external returns (ProbeVerifier verifier, HookBond bond, CheckedSwap checkedSwap, CoreSimLens lens) {
        require(block.chainid == Chains.BASE || block.chainid == Chains.BASE_SEPOLIA, "Base or Base Sepolia required");
        vm.startBroadcast();
        verifier = new ProbeVerifier();
        checkedSwap = new CheckedSwap(verifier.POOL_MANAGER(), verifier);
        lens = new CoreSimLens();
        vm.stopBroadcast();

        bond = verifier.bond();
        console2.log("ProbeVerifier", address(verifier));
        console2.log("HookBond", address(bond));
        console2.log("CheckedSwap", address(checkedSwap));
        console2.log("CoreSimLens", address(lens));
    }
}
