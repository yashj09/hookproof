// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {Chains} from "../src/Chains.sol";
import {CheckedSwap} from "../src/CheckedSwap.sol";
import {ProbeVerifier} from "../src/ProbeVerifier.sol";
import {Demo, DemoActions} from "./Demo.sol";

// Run after Deploy with PROBE_VERIFIER_ADDRESS, HOOK_BOND_ADDRESS and CHECKED_SWAP_ADDRESS set.
contract DemoSetup is Script, DemoActions {
    function run() external {
        require(block.chainid == Chains.BASE_SEPOLIA, "Base Sepolia required");
        ProbeVerifier verifier = ProbeVerifier(payable(vm.envAddress("PROBE_VERIFIER_ADDRESS")));
        CheckedSwap checkedSwap = CheckedSwap(vm.envAddress("CHECKED_SWAP_ADDRESS"));
        require(address(verifier.bond()) == vm.envAddress("HOOK_BOND_ADDRESS"), "HookBond is not the verifier's bond");
        require(address(checkedSwap.verifier()) == address(verifier), "CheckedSwap reads another verifier");

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        Demo memory demo = _setup(verifier, checkedSwap);
        vm.stopBroadcast();

        console2.log("deployer", deployer);
        console2.log("ProbeVerifier", address(verifier));
        console2.log("HookBond", address(verifier.bond()));
        console2.log("CheckedSwap", address(checkedSwap));
        console2.log("hpUSD", demo.usd);
        console2.log("hpTKN", demo.tkn);
        string memory path = vm.envOr("DEMO_DEPLOYMENT_FILE", string("deployments/base-sepolia.json"));
        _write(demo, deployer, path);
        console2.log("wrote", path);
    }
}
