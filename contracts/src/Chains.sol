// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// Uniswap v4 deployments on Base (8453) and Base Sepolia (84532).
library Chains {
    uint256 internal constant BASE = 8453;
    uint256 internal constant BASE_SEPOLIA = 84532;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    error UnsupportedChain(uint256 chainId);

    function poolManager() internal view returns (address) {
        if (block.chainid == BASE) return 0x498581fF718922c3f8e6A244956aF099B2652b2b;
        if (block.chainid == BASE_SEPOLIA) return 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408;
        revert UnsupportedChain(block.chainid);
    }

    function universalRouter() internal view returns (address) {
        if (block.chainid == BASE) return 0x6fF5693b99212Da76ad316178A184AB56D299b43;
        if (block.chainid == BASE_SEPOLIA) return 0x492E6456D9528771018DeB9E87ef7750EF184104;
        revert UnsupportedChain(block.chainid);
    }

    function quoter() internal view returns (address) {
        if (block.chainid == BASE) return 0x0d5e0F971ED27FBfF6c2837bf31316121532048D;
        if (block.chainid == BASE_SEPOLIA) return 0x4A6513c898fe1B2d0E78d3b0e0A4a151589B1cBa;
        revert UnsupportedChain(block.chainid);
    }

    function stateView() internal view returns (address) {
        if (block.chainid == BASE) return 0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71;
        if (block.chainid == BASE_SEPOLIA) return 0x571291b572ed32ce6751a2Cb2486EbEe8DEfB9B4;
        revert UnsupportedChain(block.chainid);
    }
}
