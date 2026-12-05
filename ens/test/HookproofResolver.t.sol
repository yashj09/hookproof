// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {HookproofResolver} from "../src/HookproofResolver.sol";

contract HookproofResolverTest is Test {
    string private constant URL = "https://example.invalid/api/ccip/{sender}/{data}";
    bytes32 private constant R = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798;
    bytes32 private constant S = bytes32(uint256(1));
    address private constant REGISTRY = address(0xABCD);
    bytes private constant NAME = hex"0670726f62657209686f6f6b70726f6f660365746800";
    uint64 private constant EXPIRY = 10_000;

    HookproofResolver private resolver;
    bytes private profile;
    bytes private request;
    bytes private record;
    bytes private result;

    function setUp() public {
        vm.warp(EXPIRY - 1);
        profile = abi.encodeWithSignature("text(bytes32,string)", bytes32(0), "agent-context");
        request = abi.encodeCall(HookproofResolver.resolve, (NAME, profile));
        record = abi.encode("Hookproof Prober");
        result = abi.encode(record, uint64(0), REGISTRY);

        // Recover a fixture signer from a public signature and the predicted resolver address.
        address target = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        address signer = ecrecover(_digest(target), 27, R, S);
        resolver = new HookproofResolver(signer, URL);
        assertEq(address(resolver), target, "fixture targets the deployed resolver");
    }

    function testOffchainLookupCarriesOriginalRequestAndCallback() public {
        string[] memory urls = new string[](1);
        urls[0] = URL;
        vm.expectRevert(
            abi.encodeWithSelector(
                HookproofResolver.OffchainLookup.selector,
                address(resolver),
                urls,
                request,
                HookproofResolver.resolveWithProof.selector,
                request
            )
        );
        resolver.resolve(NAME, profile);
    }

    function testValidSignatureReturnsOnlyRecord() public view {
        assertEq(resolver.resolveWithProof(_response(27), request), record, "callback returns ABI-encoded record");
    }

    function testRejectsWrongSigner() public {
        vm.expectRevert(HookproofResolver.InvalidSignature.selector);
        resolver.resolveWithProof(_response(28), request);
    }

    function testRejectsExpiredSignature() public {
        vm.warp(EXPIRY + 1);
        vm.expectRevert(HookproofResolver.ExpiredResponse.selector);
        resolver.resolveWithProof(_response(27), request);
    }

    function testRejectsResponseForDifferentRequest() public {
        bytes memory otherRequest =
            abi.encodeCall(HookproofResolver.resolve, (NAME, abi.encodeWithSignature("addr(bytes32)", bytes32(0))));
        vm.expectRevert(HookproofResolver.InvalidSignature.selector);
        resolver.resolveWithProof(_response(27), otherRequest);
    }

    function testRejectsResponseForDifferentResolver() public {
        HookproofResolver other = new HookproofResolver(resolver.signer(), URL);
        vm.expectRevert(HookproofResolver.InvalidSignature.selector);
        other.resolveWithProof(_response(27), request);
    }

    function testRejectsTamperedProvenance() public {
        bytes memory tampered = abi.encode(record, uint64(1), REGISTRY);
        vm.expectRevert(HookproofResolver.InvalidSignature.selector);
        resolver.resolveWithProof(abi.encode(tampered, EXPIRY, abi.encodePacked(R, S, uint8(27))), request);
    }

    function _response(uint8 v) private view returns (bytes memory) {
        return abi.encode(result, EXPIRY, abi.encodePacked(R, S, v));
    }

    function _digest(address target) private view returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1900", target, EXPIRY, keccak256(request), keccak256(result)));
    }
}
