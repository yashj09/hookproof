// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Clones} from "openzeppelin-contracts/contracts/proxy/Clones.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ProbeProxy} from "./ProbeProxy.sol";
import {ProbeSwap, SwapRequest, TransientLock} from "./ProbeSwap.sol";
import {IVerdictRegistry, FLAG_SENDER_DISCRIMINATION} from "./Verdict.sol";

contract CheckedSwap is TransientLock {
    using ProbeSwap for SwapRequest;
    using Clones for address;

    IPoolManager public immutable poolManager;
    IVerdictRegistry public immutable verifier;
    ProbeProxy private immutable proxyImplementation;

    error InvalidTakeLimit();
    error SenderDiscrimination(address hook);
    error InsufficientOutput(uint128 delivered, uint128 required);

    constructor(IPoolManager poolManager_, IVerdictRegistry verifier_) {
        poolManager = poolManager_;
        verifier = verifier_;
        proxyImplementation = new ProbeProxy(poolManager_);
    }

    function swap(PoolKey calldata key, bool zeroForOne, uint128 amountIn, uint16 maxTakeBps, uint128 minOut)
        external
        payable
        nonReentrant
        returns (uint128 delivered)
    {
        if (maxTakeBps > 10_000) revert InvalidTakeLimit();
        address hook = address(key.hooks);
        if (hook != address(0) && (verifier.latest(hook).flags & FLAG_SENDER_DISCRIMINATION) != 0) {
            revert SenderDiscrimination(hook);
        }

        SwapRequest memory request = SwapRequest(key, zeroForOne, amountIn, "");
        ProbeProxy proxy = ProbeProxy(payable(address(proxyImplementation).clone()));
        request.fund(address(proxy));
        uint128 coreOut = request.coreOut(poolManager);
        uint128 required = uint128(uint256(coreOut) * (10_000 - maxTakeBps) / 10_000);
        if (minOut > required) required = minOut;
        (, delivered) = proxy.execute{value: msg.value}(request, msg.sender);
        if (delivered < required) revert InsufficientOutput(delivered, required);
    }
}
