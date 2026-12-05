// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {HookproofResolver} from "../src/HookproofResolver.sol";

interface IETHRegistrar {
    function isAvailable(string calldata label) external view returns (bool);
    function MIN_COMMITMENT_AGE() external view returns (uint256);
    function getRegisterPrice(string calldata label, uint64 duration, address paymentToken)
        external
        view
        returns (uint256 base, uint256 premium);
    function makeCommitment(
        string calldata label,
        address owner,
        bytes32 secret,
        address subregistry,
        address resolver,
        uint64 duration,
        bytes32 referrer
    ) external view returns (bytes32);
    function commit(bytes32 commitment) external;
    function register(
        string calldata label,
        address owner,
        bytes32 secret,
        address subregistry,
        address resolver,
        uint64 duration,
        address paymentToken,
        bytes32 referrer
    ) external returns (uint256 tokenId);
}

interface IETHRegistry {
    function getTokenId(uint256 anyId) external view returns (uint256);
    function ownerOf(uint256 tokenId) external view returns (address);
    function getResolver(string calldata label) external view returns (address);
    function setResolver(uint256 tokenId, address resolver) external;
}

interface IMockUSDC {
    function balanceOf(address account) external view returns (uint256);
    function mint(address to, uint256 amount) external;
    function approve(address spender, uint256 amount) external returns (bool);
}

abstract contract ENSv2Script is Script {
    string internal constant LABEL = "hookproof";
    IETHRegistrar internal constant REGISTRAR = IETHRegistrar(0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3);
    IETHRegistry internal constant REGISTRY = IETHRegistry(0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4);
    IMockUSDC internal constant MOCK_USDC = IMockUSDC(0x240b0316Df57887DBBE58b586508b19e633a14aa);

    modifier sepolia() {
        require(block.chainid == 11155111, "Expected Sepolia");
        _;
    }

    function _commit(bytes32 commitment) internal {
        require(REGISTRAR.isAvailable(LABEL), "Name unavailable");
        REGISTRAR.commit(commitment);
    }

    function _reveal(address payer, address owner, bytes32 secret, address resolver, uint64 duration)
        internal
        returns (uint256 tokenId)
    {
        (uint256 base, uint256 premium) = REGISTRAR.getRegisterPrice(LABEL, duration, address(MOCK_USDC));
        uint256 price = base + premium;
        uint256 balance = MOCK_USDC.balanceOf(payer);
        if (balance < price) MOCK_USDC.mint(payer, price - balance);
        require(MOCK_USDC.approve(address(REGISTRAR), price), "MockUSDC approval failed");
        tokenId =
            REGISTRAR.register(LABEL, owner, secret, address(0), resolver, duration, address(MOCK_USDC), bytes32(0));
        console2.log("Registration price (MockUSDC base units)", price);
        console2.log("Registered token ID", tokenId);
    }

    function _setResolver(address resolver) internal {
        require(resolver.code.length != 0, "Resolver has no code");
        uint256 tokenId = REGISTRY.getTokenId(uint256(keccak256(bytes(LABEL))));
        REGISTRY.setResolver(tokenId, resolver);
        require(REGISTRY.getResolver(LABEL) == resolver, "Resolver update not visible");
        console2.log("Registry resolver", resolver);
    }
}

contract DeployResolver is ENSv2Script {
    function run(address deployer, address signer, string calldata gatewayUrl)
        external
        sepolia
        returns (HookproofResolver resolver)
    {
        vm.startBroadcast(deployer);
        resolver = new HookproofResolver(signer, gatewayUrl);
        vm.stopBroadcast();
        console2.log("HookproofResolver", address(resolver));
    }
}

contract RegisterHookproof is ENSv2Script {
    function commitment(address owner, bytes32 secret, address resolver, uint64 duration)
        external
        view
        sepolia
        returns (bytes32)
    {
        return REGISTRAR.makeCommitment(LABEL, owner, secret, address(0), resolver, duration, bytes32(0));
    }

    function commit(address payer, bytes32 commitment_) external sepolia {
        vm.startBroadcast(payer);
        _commit(commitment_);
        vm.stopBroadcast();
    }

    function reveal(address payer, address owner, bytes32 secret, address resolver, uint64 duration)
        external
        sepolia
        returns (uint256 tokenId)
    {
        vm.startBroadcast(payer);
        tokenId = _reveal(payer, owner, secret, resolver, duration);
        vm.stopBroadcast();
    }
}

contract SetHookproofResolver is ENSv2Script {
    function run(address operator, address resolver) external sepolia {
        vm.startBroadcast(operator);
        _setResolver(resolver);
        vm.stopBroadcast();
    }
}
