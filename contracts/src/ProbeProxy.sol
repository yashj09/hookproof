// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ProbeSwap, SwapRequest} from "./ProbeSwap.sol";

contract ProbeProxy is IUnlockCallback {
    using ProbeSwap for SwapRequest;
    using SafeCast for uint256;

    IPoolManager private immutable manager;
    address private immutable controller;

    error Unauthorized();
    error InvalidSwapDelta();
    error PreviewDelta(BalanceDelta delta);

    constructor(IPoolManager manager_) {
        manager = manager_;
        controller = msg.sender;
    }

    modifier onlyController() {
        if (msg.sender != controller) revert Unauthorized();
        _;
    }

    receive() external payable {}

    function preview(SwapRequest calldata request) external onlyController {
        manager.unlock(abi.encode(request, address(0)));
    }

    function execute(SwapRequest calldata request, address recipient)
        external
        payable
        onlyController
        returns (uint128 actualOut, uint128 delivered)
    {
        Currency output = request.output();
        address receiver = output.isAddressZero() ? address(this) : recipient;
        uint256 beforeBalance = output.balanceOf(receiver);
        uint128 spent;
        (spent, actualOut) = abi.decode(manager.unlock(abi.encode(request, receiver)), (uint128, uint128));
        delivered = (output.balanceOf(receiver) - beforeBalance).toUint128();

        // Native output reaches the recipient after the manager has locked again.
        if (output.isAddressZero() && delivered != 0) output.transfer(recipient, delivered);
        uint128 refund = request.amountIn - spent;
        if (refund != 0) request.input().transfer(recipient, refund);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(manager)) revert Unauthorized();

        (SwapRequest memory request, address receiver) = abi.decode(data, (SwapRequest, address));
        BalanceDelta delta = manager.swap(request.key, request.params(), request.hookData);
        (int128 inputDelta, int128 outputDelta) =
            request.zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());
        if (inputDelta > 0 || outputDelta < 0 || -int256(inputDelta) > int256(uint256(request.amountIn))) {
            revert InvalidSwapDelta();
        }
        // PoolManager returns the caller delta after applying the hook's return deltas.
        if (receiver == address(0)) revert PreviewDelta(delta);

        uint128 spent = uint128(uint256(-int256(inputDelta)));
        if (spent != 0) {
            Currency input = request.input();
            manager.sync(input);
            if (input.isAddressZero()) {
                manager.settle{value: spent}();
            } else {
                input.transfer(address(manager), spent);
                manager.settle();
            }
        }
        if (outputDelta != 0) manager.take(request.output(), receiver, uint128(outputDelta));
        return abi.encode(spent, uint128(outputDelta));
    }
}
