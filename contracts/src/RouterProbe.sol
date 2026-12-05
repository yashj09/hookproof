// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {ProbeSwap, SwapRequest} from "./ProbeSwap.sol";

interface IUniversalRouter {
    error V4TooLittleReceived(uint256 minimum, uint256 received);

    struct ExactInputSingleParams {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountIn;
        uint128 amountOutMinimum;
        bytes hookData;
    }

    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

interface IPermit2 {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

IUniversalRouter constant BASE_ROUTER = IUniversalRouter(0x6fF5693b99212Da76ad316178A184AB56D299b43);
IPermit2 constant BASE_PERMIT2 = IPermit2(0x000000000022D473030F116dDEE9F6B43aC78BA3);

contract RouterProbe {
    using ProbeSwap for SwapRequest;
    using SafeTransferLib for ERC20;
    using SafeCast for uint256;

    bytes1 private constant TRANSFER = 0x05;
    bytes1 private constant V4_SWAP = 0x10;
    bytes1 private constant SWAP_EXACT_IN_SINGLE = 0x06;
    bytes1 private constant SETTLE_ALL = 0x0c;
    bytes1 private constant TAKE = 0x0e;

    address private immutable controller = msg.sender;

    error Unauthorized();
    error InvalidObservation();
    error InvalidNativeRefund();

    receive() external payable {}

    function execute(SwapRequest calldata request, address recipient)
        external
        payable
        returns (uint128 amountOut, uint128 delivered)
    {
        if (msg.sender != controller) revert Unauthorized();
        Currency input = request.input();
        address token = Currency.unwrap(input);
        uint256 inputBaseline;
        if (input.isAddressZero()) {
            inputBaseline = address(BASE_ROUTER).balance;
        } else {
            inputBaseline = input.balanceOf(address(this)) - request.amountIn;
            ERC20(token).safeApprove(address(BASE_PERMIT2), request.amountIn);
            BASE_PERMIT2.approve(token, address(BASE_ROUTER), request.amountIn, uint48(block.timestamp));
        }

        Currency output = request.output();
        address receiver = output.isAddressZero() ? address(this) : recipient;
        uint256 beforeBalance = output.balanceOf(receiver);
        amountOut = _swap(request, input, output, receiver);
        delivered = (output.balanceOf(receiver) - beforeBalance).toUint128();
        if (output.isAddressZero() && receiver != recipient && delivered != 0) output.transfer(recipient, delivered);

        if (input.isAddressZero()) {
            _refundNative(inputBaseline, recipient);
        } else {
            ERC20(token).safeApprove(address(BASE_PERMIT2), 0);
            BASE_PERMIT2.approve(token, address(BASE_ROUTER), 0, 0);
            uint256 refund = input.balanceOf(address(this)) - inputBaseline;
            if (refund != 0 && recipient != address(this)) input.transfer(recipient, refund);
        }
    }

    function _swap(SwapRequest calldata request, Currency input, Currency output, address receiver)
        private
        returns (uint128 amountOut)
    {
        IUniversalRouter.ExactInputSingleParams memory swapParams = IUniversalRouter.ExactInputSingleParams(
            request.key, request.zeroForOne, request.amountIn, type(uint128).max, request.hookData
        );
        bytes memory actionCodes = abi.encodePacked(SWAP_EXACT_IN_SINGLE, SETTLE_ALL);
        bytes[] memory actions = new bytes[](2);
        actions[0] = abi.encode(swapParams);
        actions[1] = abi.encode(input, uint256(request.amountIn));
        bytes[] memory commands = new bytes[](1);
        commands[0] = abi.encode(actionCodes, actions);

        // The swap slippage check exposes the caller delta before any output token transfer.
        try BASE_ROUTER.execute{value: msg.value}(abi.encodePacked(V4_SWAP), commands, block.timestamp) {
            revert InvalidObservation();
        } catch (bytes memory reason) {
            amountOut = _observedOutput(reason);
        }

        // Taking exactly the observed output makes any changed delta fail to settle.
        swapParams.amountOutMinimum = amountOut;
        if (amountOut != 0) {
            actions = new bytes[](3);
            actions[1] = abi.encode(input, uint256(request.amountIn));
            actions[2] = abi.encode(output, receiver, uint256(amountOut));
            actionCodes = abi.encodePacked(actionCodes, TAKE);
        }
        actions[0] = abi.encode(swapParams);
        commands[0] = abi.encode(actionCodes, actions);
        BASE_ROUTER.execute{value: msg.value}(abi.encodePacked(V4_SWAP), commands, block.timestamp);
    }

    function _refundNative(uint256 baseline, address recipient) private {
        // Return only this swap's unspent value. A sweep could include the router's existing balance.
        uint256 refund = address(BASE_ROUTER).balance - baseline;
        if (refund == 0) return;
        if (refund > msg.value) revert InvalidNativeRefund();
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(address(0), recipient, refund);
        BASE_ROUTER.execute(abi.encodePacked(TRANSFER), inputs, block.timestamp);
    }

    function _observedOutput(bytes memory reason) private pure returns (uint128) {
        if (reason.length != 68) revert InvalidObservation();
        bytes4 selector;
        uint256 minimum;
        uint256 received;
        assembly ("memory-safe") {
            selector := mload(add(reason, 32))
            minimum := mload(add(reason, 36))
            received := mload(add(reason, 68))
        }
        if (
            selector != IUniversalRouter.V4TooLittleReceived.selector || minimum != type(uint128).max
                || received > uint128(type(int128).max)
        ) revert InvalidObservation();
        return uint128(received);
    }
}
