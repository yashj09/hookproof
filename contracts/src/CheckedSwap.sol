// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Clones} from "openzeppelin-contracts/contracts/proxy/Clones.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ProbeProxy} from "./ProbeProxy.sol";
import {ProbeSwap, SwapRequest, TransientLock} from "./ProbeSwap.sol";
import {RouterProbe} from "./RouterProbe.sol";
import {
    IVerdictRegistry,
    Verdict,
    FLAG_SENDER_DISCRIMINATION,
    FRESH_PATH_REFUSED,
    SENDER_PATH_FAILURES
} from "./Verdict.sol";

contract CheckedSwap is TransientLock {
    using ProbeSwap for SwapRequest;
    using Clones for address;

    IPoolManager public immutable poolManager;
    IVerdictRegistry public immutable verifier;
    ProbeProxy private immutable proxyImplementation;
    RouterProbe private immutable routerProbe;

    error OnlySelf();
    error InvalidTakeLimit();
    error SenderDiscrimination(address hook);
    error InsufficientOutput(uint128 delivered, uint128 required);

    constructor(IPoolManager poolManager_, IVerdictRegistry verifier_) {
        poolManager = poolManager_;
        verifier = verifier_;
        proxyImplementation = new ProbeProxy(poolManager_);
        routerProbe = new RouterProbe();
    }

    function swap(PoolKey calldata key, bool zeroForOne, uint128 amountIn, uint16 maxTakeBps, uint128 minOut)
        external
        payable
        nonReentrant
        returns (uint128 delivered)
    {
        if (maxTakeBps > 10_000) revert InvalidTakeLimit();
        _checkVerdict(key, zeroForOne);

        SwapRequest memory request = SwapRequest(key, zeroForOne, amountIn, "");
        uint128 coreOut;
        (coreOut, delivered) = _execute(request);
        uint128 required = uint128(uint256(coreOut) * (10_000 - maxTakeBps) / 10_000);
        if (minOut > required) required = minOut;
        if (delivered < required) revert InsufficientOutput(delivered, required);
    }

    function _execute(SwapRequest memory request) private returns (uint128 coreOut, uint128 delivered) {
        try this.executeFresh{value: msg.value}(request, msg.sender) returns (uint128 core, uint128 output) {
            return (core, output);
        } catch (bytes memory reason) {
            if (!_hookReverted(reason, address(request.key.hooks))) {
                assembly ("memory-safe") {
                    revert(add(reason, 32), mload(reason))
                }
            }
            request.fund(address(routerProbe));
            coreOut = request.coreOut(poolManager);
            (, delivered) = routerProbe.execute{value: msg.value}(request, msg.sender);
        }
    }

    function executeFresh(SwapRequest calldata request, address recipient)
        external
        payable
        returns (uint128 coreOut, uint128 delivered)
    {
        if (msg.sender != address(this)) revert OnlySelf();
        ProbeProxy proxy = ProbeProxy(payable(address(proxyImplementation).clone()));
        request.fundFrom(recipient, address(proxy));
        coreOut = request.coreOut(poolManager);
        (, delivered) = proxy.execute{value: msg.value}(request, recipient);
    }

    function _checkVerdict(PoolKey calldata key, bool zeroForOne) private view {
        address hook = address(key.hooks);
        if (hook == address(0)) return;
        Verdict memory verdict = verifier.latest(hook);
        if (verdict.flags & FLAG_SENDER_DISCRIMINATION == 0) return;
        if (
            verdict.poolId == PoolId.unwrap(key.toId()) && verdict.zeroForOne == zeroForOne
                && verifier.pathFailures(verdict.probeId) & SENDER_PATH_FAILURES == FRESH_PATH_REFUSED
        ) return;
        revert SenderDiscrimination(hook);
    }

    function _hookReverted(bytes memory reason, address hook) private pure returns (bool) {
        if (hook == address(0) || reason.length < 68) return false;
        bytes4 wrapper;
        uint256 target;
        bytes4 callback;
        assembly ("memory-safe") {
            wrapper := mload(add(reason, 32))
            target := mload(add(reason, 36))
            callback := mload(add(reason, 68))
        }
        return wrapper == CustomRevert.WrappedError.selector && target == uint160(hook)
            && (callback == IHooks.beforeSwap.selector || callback == IHooks.afterSwap.selector);
    }
}
