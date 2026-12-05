// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ENSv2Script, console2} from "./ENSv2.s.sol";
import {HookproofResolver} from "../src/HookproofResolver.sol";

contract Rehearse is ENSv2Script {
    function run() external sepolia {
        address owner = address(0xA11CE);
        bytes32 salt = keccak256("Hookproof fork rehearsal");
        uint64 duration = 365 days;
        HookproofResolver resolver = new HookproofResolver(address(0xB0B), "https://example.invalid/api/ccip");
        console2.log("Rehearsal resolver", address(resolver));
        bytes32 commitment = REGISTRAR.makeCommitment(LABEL, owner, salt, address(0), address(0), duration, bytes32(0));

        vm.startPrank(owner);
        _commit(commitment);
        vm.warp(block.timestamp + REGISTRAR.MIN_COMMITMENT_AGE() + 1);
        uint256 tokenId = _reveal(owner, owner, salt, address(0), duration);
        require(REGISTRY.ownerOf(tokenId) == owner, "Registration owner mismatch");
        _setResolver(address(resolver));
        vm.stopPrank();
    }
}
