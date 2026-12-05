// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

contract HookproofResolver {
    address public immutable signer;
    string public gatewayUrl;

    error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData);
    error InvalidConfiguration();
    error ExpiredResponse();
    error InvalidSignature();

    constructor(address signer_, string memory gatewayUrl_) {
        if (signer_ == address(0) || bytes(gatewayUrl_).length == 0) revert InvalidConfiguration();
        signer = signer_;
        gatewayUrl = gatewayUrl_;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 || interfaceId == this.resolve.selector;
    }

    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory) {
        bytes memory request = abi.encodeCall(this.resolve, (name, data));
        string[] memory urls = new string[](1);
        urls[0] = gatewayUrl;
        revert OffchainLookup(address(this), urls, request, this.resolveWithProof.selector, request);
    }

    function resolveWithProof(bytes calldata response, bytes calldata request) external view returns (bytes memory) {
        (bytes memory result, uint64 expires, bytes memory signature) = abi.decode(response, (bytes, uint64, bytes));
        if (expires < block.timestamp) revert ExpiredResponse();
        if (signature.length != 65) revert InvalidSignature();
        (bytes32 r, bytes32 s) = abi.decode(signature, (bytes32, bytes32));
        uint8 v = uint8(signature[64]);
        if (uint256(s) > 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0) {
            revert InvalidSignature();
        }

        bytes32 digest =
            keccak256(abi.encodePacked(hex"1900", address(this), expires, keccak256(request), keccak256(result)));
        if (ecrecover(digest, v, r, s) != signer) revert InvalidSignature();

        // Provenance is signed with the record, but the ENS profile expects only the record bytes.
        (bytes memory record,,) = abi.decode(result, (bytes, uint64, address));
        return record;
    }
}
