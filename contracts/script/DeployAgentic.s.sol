// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {Chains} from "../src/Chains.sol";
import {IProbeVerdicts} from "../src/IProbeVerdicts.sol";
import {PredictionBook} from "../src/PredictionBook.sol";
import {ProbeBounty} from "../src/ProbeBounty.sol";

contract DeployAgentic is Script {
    string private constant MANIFEST = "deployments/base-sepolia.json";
    uint256 private constant DEPLOY_GAS = 1_500_000;
    uint256 private constant POST_GAS = 250_000;
    uint256 private constant BOUNTY = 0.0005 ether;

    function run() external {
        string memory json = vm.readFile(MANIFEST);
        require(block.chainid == Chains.BASE_SEPOLIA && vm.parseJsonUint(json, ".chainId") == block.chainid);
        IProbeVerdicts verifier = IProbeVerdicts(vm.parseJsonAddress(json, ".probeVerifier"));
        require(address(verifier).code.length != 0, "ProbeVerifier missing");
        string[4] memory names = ["honest", "feeTaker", "routerOnly", "senderDiscriminator"];

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        bytes32 salt = bytes32(uint256(uint160(deployer)));
        ProbeBounty bounty =
            ProbeBounty(_deploy(salt, abi.encodePacked(type(ProbeBounty).creationCode, abi.encode(verifier))));
        address book = _deploy(salt, abi.encodePacked(type(PredictionBook).creationCode, abi.encode(verifier)));
        for (uint256 i; i < names.length; ++i) {
            bytes32 poolId = vm.parseJsonBytes32(json, string.concat(".pools.", names[i], ".poolId"));
            uint256 id = bounty.post{gas: POST_GAS, value: BOUNTY}(poolId);
            console2.log(names[i], "bounty ID / wei", id, BOUNTY);
            console2.logBytes32(poolId);
        }
        vm.stopBroadcast();

        console2.log("ProbeVerifier", address(verifier));
        console2.log("ProbeBounty", address(bounty));
        console2.log("PredictionBook", book);

        string memory path = vm.envOr("AGENTIC_DEPLOYMENT_FILE", MANIFEST);
        string memory record = "agenticDeployment";
        vm.serializeJson(record, json);
        vm.serializeAddress(record, "probeBounty", address(bounty));
        vm.writeJson(vm.serializeAddress(record, "predictionBook", book), path);
        console2.log("wrote", path);
    }

    function _deploy(bytes32 salt, bytes memory initCode) private returns (address deployed) {
        // A factory call lets Forge record an explicit gas limit, which Solidity's new does not support.
        deployed = vm.computeCreate2Address(salt, keccak256(initCode), CREATE2_FACTORY);
        (bool ok,) = CREATE2_FACTORY.call{gas: DEPLOY_GAS}(abi.encodePacked(salt, initCode));
        require(ok && deployed.code.length != 0, "agentic deployment failed");
    }
}
