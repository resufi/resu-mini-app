import type { Mandate } from "./config.ts";
import type { EvmPoolContracts } from "./evm.ts";

export const MSFT: EvmPoolContracts = {
	chain: "base",
	vault: "0xbdE9A67503AbF98cE4ac27383fD73487A2e00158",

	asset: "0xB200000000000000000000Ab99cFa739E253872B",
	trancheTokens: [
		"0xE73c37DCCdF52e9f63B73c06ea1CA86be3F8D2D4", // jrMSFT
		"0x0649f53E182ba062bf7560193b7480250cd807CF", // mlMSFT
		"0xb878f4349Cb25702472fF55732a31455f3DB3345", // srMSFT
	],
};

export const MSFT_MANDATE: Mandate = {
	maxLossBps: 0,
	withdrawDelay: 86400, // 1 day (matches the on-chain withdraw window)
	seniorFeeBps: 0,
	seniorFeeToMezzBps: 0,
	mezzFeeBps: 0,
	seniorRateBps: 600,
	mezzRateBps: 1000,
	weights: [20, 20, 60],
	minDeposit: (10n ** 18n * 5n).toString(),
};

export const NVDA: EvmPoolContracts = {
	chain: "base",
	vault: "0x2D5cf1c6337443AAAa349119A2FAA9e719f566E3",

	asset: "0xb20000000000000000000078ee7ce2fE4908108C",
	trancheTokens: [
		"0x868d3A8E1a55fb953Ca7b443D334fde60f33dFEB", // jrNVDA
		"0xBa381a91B5eDA6b4E81c5dF9ec7625600398c2E6", // mlNVDA
		"0xa62Ce45DB8C157CB972b98f466A16a8A6dE87Af3", // srNVDA
	],
};

export const NVDA_MANDATE: Mandate = {
	maxLossBps: 0,
	withdrawDelay: 86400,
	seniorFeeBps: 0,
	seniorFeeToMezzBps: 0,
	mezzFeeBps: 0,
	seniorRateBps: 700,
	mezzRateBps: 1200,
	weights: [30, 30, 40],
	minDeposit: (10n ** 18n * 5n).toString(),
};

export const WAETH: EvmPoolContracts = {
	chain: "base",
	vault: "0x1926dFE8C44F3f6bd7957EA9aFAa08C7CD38dAcD",

	// Aave V3 wrapped WETH (ERC-4626); users wrap WETH before depositing.
	asset: "0xe298b938631f750DD409fB18227C4a23dCdaab9b",
	trancheTokens: [
		"0xE2285eC35624B8968Ce437D9dA6Be51163EA187c", // jrwaETH
		"0xC8B400f20F2665a831B431e86399A5519928C476", // mlwaETH
		"0xE0088a78147a67608cC288C9E9ce13e204cb346a", // srwaETH
	],
};

export const WAETH_MANDATE: Mandate = {
	maxLossBps: 0,
	withdrawDelay: 86400,
	seniorFeeBps: 0,
	seniorFeeToMezzBps: 0,
	mezzFeeBps: 0,
	seniorRateBps: 600,
	mezzRateBps: 1000,
	weights: [35, 35, 30],
	minDeposit: (10n ** 18n * 10n).toString(),
};

export const CBBTC: EvmPoolContracts = {
	chain: "base",
	vault: "0xE1e4cFD53EF63309a8503826b820Fc33aeEE2cdA",

	// Coinbase Wrapped BTC (ERC-20, 8 decimals).
	asset: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf",
	trancheTokens: [
		"0xF8482a0284218742502FB57655436470D58Baa21", // jrBTC
		"0xDb4cC08a965AC942999735436d4EdC4e0e7B0fB4", // mlBTC
		"0x997830A507102Bc37952b21F7f1FEe5D1915451b", // srBTC
	],
};

export const CBBTC_MANDATE: Mandate = {
	maxLossBps: 0,
	withdrawDelay: 86400, // 1 day (matches the on-chain withdraw window)
	seniorFeeBps: 0,
	seniorFeeToMezzBps: 0,
	mezzFeeBps: 0,
	seniorRateBps: 600,
	mezzRateBps: 1100,
	weights: [30, 30, 40],
	minDeposit: (10n ** 18n * 10n).toString(),
};
