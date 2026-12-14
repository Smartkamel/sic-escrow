// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SicSupportedChain} from "../src/SicSupportedChain.sol";
import {SICEscrowV04} from "../contracts/SICEscrowV04.sol";

/// @title BaseSepoliaBlocklistUSDC
/// @notice Testnet-only ERC20 with address blocklisting for exercising v0.4 pull-recovery on Base Sepolia.
/// @dev Enforces SicSupportedChain(false) so it can never deploy on Base mainnet (8453).
contract BaseSepoliaBlocklistUSDC is SicSupportedChain, ERC20 {
    address public immutable admin;
    mapping(address account => bool blocked) public blocked;

    error NotAdmin();

    constructor() ERC20("Base Sepolia Blocklist USDC", "tbUSDC") {
        _requireSupportedChain();
        admin = msg.sender;
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlocked(address account, bool next) external {
        if (msg.sender != admin) revert NotAdmin();
        blocked[account] = next;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (to != address(0) && blocked[to]) revert("tbUSDC: recipient blocklisted");
        super._update(from, to, value);
    }
}

/// @title DeployV04BaseSepolia
/// @notice Testnet-only deployment script for SICEscrowV04 (draft) on Base Sepolia (chainId 84532).
contract DeployV04BaseSepolia is Script {
    uint256 internal constant BASE_SEPOLIA = 84532;
    address internal constant BASE_MAINNET_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;

    function run() external {
        if (block.chainid != BASE_SEPOLIA) {
            revert("DeployV04BaseSepolia: requires Base Sepolia chainId 84532");
        }

        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);
        address treasury = vm.envOr("FEE_RECIPIENT", deployer);
        address arbiter = vm.envOr("ARBITER", deployer);
        address usdcAddr = vm.envOr("USDC_ADDRESS", address(0));

        if (usdcAddr == BASE_MAINNET_USDC) {
            revert("DeployV04BaseSepolia: refusing Base mainnet USDC on testnet");
        }

        uint16 feeBps = uint16(vm.envOr("FEE_BPS", uint256(50)));
        uint64 reviewWindow = uint64(vm.envOr("REVIEW_WINDOW", uint256(60)));

        vm.startBroadcast(deployerKey);
        if (usdcAddr == address(0)) {
            BaseSepoliaBlocklistUSDC testToken = new BaseSepoliaBlocklistUSDC();
            testToken.mint(deployer, 1_000e6);
            usdcAddr = address(testToken);
        }
        // Always pass mainnetEnabled = false for draft v0.4 testnet deployments.
        SICEscrowV04 escrow = new SICEscrowV04(usdcAddr, treasury, arbiter, feeBps, reviewWindow, false);
        vm.stopBroadcast();

        console2.log("V04_ESCROW", address(escrow));
        console2.log("TEST_USDC", usdcAddr);
        console2.log("CHAIN_ID", block.chainid);
        console2.log("FEE_BPS", uint256(feeBps));
        console2.log("REVIEW_WINDOW", uint256(reviewWindow));
        console2.log("DRAFT_TESTNET_ONLY", uint256(1));
    }
}

/// @title RunV04FlowsBaseSepolia
/// @notice Exercises all v0.4 flows on Base Sepolia against a deployed SICEscrowV04 + BaseSepoliaBlocklistUSDC.
contract RunV04FlowsBaseSepolia is Script {
    uint256 internal constant BASE_SEPOLIA = 84532;

    function run() external {
        if (block.chainid != BASE_SEPOLIA) {
            revert("RunV04FlowsBaseSepolia: requires Base Sepolia chainId 84532");
        }

        uint256 posterKey = vm.envUint("PRIVATE_KEY");
        uint256 workerKey = vm.envUint("WORKER_PRIVATE_KEY");
        uint256 arbiterKey = vm.envUint("TASK_ARBITER_PRIVATE_KEY");
        address poster = vm.addr(posterKey);
        address worker = vm.addr(workerKey);
        address taskArbiter = vm.addr(arbiterKey);
        address alternate = vm.envOr("ALTERNATE_RECIPIENT", poster);

        SICEscrowV04 escrow = SICEscrowV04(payable(vm.envAddress("V04_ESCROW_ADDRESS")));
        BaseSepoliaBlocklistUSDC token = BaseSepoliaBlocklistUSDC(vm.envAddress("TEST_USDC_ADDRESS"));

        uint64 longDeadline = uint64(block.timestamp + 1 days);

        vm.startBroadcast(posterKey);
        token.mint(poster, 100e6);
        token.approve(address(escrow), type(uint256).max);
        uint256 bountyId = escrow.postBounty(10e6, longDeadline, keccak256("sep-bounty"), address(0));
        vm.stopBroadcast();

        // Bounty proposal -> selectSubmission -> acceptTask -> pull claim to alternate
        vm.startBroadcast(workerKey);
        escrow.submitProposal(bountyId, keccak256("sep-proposal-v1"));
        vm.stopBroadcast();

        vm.startBroadcast(posterKey);
        escrow.selectSubmission(bountyId, worker);
        escrow.acceptTask(bountyId);
        vm.stopBroadcast();

        vm.startBroadcast(workerKey);
        escrow.claim(alternate, 9_950_000);
        vm.stopBroadcast();

        // Blocklisted-worker recovery via EIP-712 claimFor
        vm.startBroadcast(posterKey);
        uint256 blockedId = escrow.postAndAssign(10e6, longDeadline, keccak256("sep-blocked"), worker, address(0));
        vm.stopBroadcast();

        vm.startBroadcast(workerKey);
        escrow.submitResult(blockedId, keccak256("sep-blocked-res"));
        vm.stopBroadcast();

        vm.startBroadcast(posterKey);
        token.setBlocked(worker, true);
        escrow.acceptTask(blockedId);
        vm.stopBroadcast();

        uint64 expiry = uint64(block.timestamp + 1 hours);
        bytes32 digest = escrow.claimDigest(worker, alternate, 9_950_000, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(workerKey, digest);
        bytes memory sig = abi.encodePacked(r, s, v);

        vm.startBroadcast(posterKey);
        escrow.claimFor(worker, alternate, 9_950_000, expiry, sig);
        token.setBlocked(worker, false);
        vm.stopBroadcast();

        // Per-task arbiter dispute & 50/50 resolution
        vm.startBroadcast(posterKey);
        uint256 dispId = escrow.postAndAssign(10e6, longDeadline, keccak256("sep-dispute"), worker, taskArbiter);
        vm.stopBroadcast();

        vm.startBroadcast(workerKey);
        escrow.submitResult(dispId, keccak256("sep-dispute-res"));
        vm.stopBroadcast();

        vm.startBroadcast(posterKey);
        escrow.disputeTask(dispId, keccak256("sep-dispute-reason"));
        vm.stopBroadcast();

        vm.startBroadcast(arbiterKey);
        escrow.resolveDispute(dispId, 5000);
        vm.stopBroadcast();

        console2.log("BOUNTY_ID", bountyId);
        console2.log("BLOCKED_RECOVERY_ID", blockedId);
        console2.log("DISPUTE_ID", dispId);
    }
}
