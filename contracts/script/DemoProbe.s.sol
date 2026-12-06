// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {Verdict} from "../src/Verdict.sol";
import {Demo, DemoActions} from "./Demo.sol";

// Run after DemoSetup. Reads the addresses DemoSetup wrote.
contract DemoProbe is Script, DemoActions {
    function run() external {
        Demo memory demo = _read(vm.envOr("DEMO_DEPLOYMENT_FILE", string("deployments/base-sepolia.json")));

        vm.startBroadcast();
        (Verdict[4] memory verdicts, uint128 checkedDelivered) = _probe(demo);
        vm.stopBroadcast();

        string[4] memory names = ["honest", "feeTaker", "routerOnly", "senderDiscriminator"];
        for (uint256 i; i < verdicts.length; ++i) {
            _log(demo, names[i], verdicts[i]);
        }
        console2.log("CheckedSwap on the honest pool delivered", checkedDelivered);
    }

    function _log(Demo memory demo, string memory name, Verdict memory verdict) private view {
        console2.log("---", name, verdict.hook);
        console2.log("  poolId", vm.toString(verdict.poolId));
        console2.log("  probeId / block", verdict.probeId, verdict.blockNumber);
        console2.log("  zeroForOne / amountIn", verdict.zeroForOne, verdict.amountIn);
        console2.log("  quoterOut", verdict.quoterOut);
        console2.log("  routerOut", verdict.routerOut);
        console2.log("  freshOut ", verdict.freshOut);
        console2.log("  actualOut", verdict.actualOut);
        console2.log("  coreOut  ", verdict.coreOut);
        console2.log("  takeVsCore", verdict.takeVsCore);
        console2.log("  takeBps / flags", verdict.takeBps, verdict.flags);
        console2.log(
            "  pathFailures / realPath",
            demo.verifier.pathFailures(verdict.probeId),
            uint8(demo.verifier.realPath(verdict.probeId))
        );
        (,,,, uint256 bonded) = demo.verifier.bond().bonds(verdict.poolId);
        console2.log("  bond escrowed now (wei)", bonded);
    }
}
