import type { Mandate } from "./config.ts";
import type { EvmPoolContracts } from "./evm.ts";

export const CONTRACTS: EvmPoolContracts = {
	chain: "arbitrum",
	vault: "0xE078943a7C021b5d9ADCD94F2bC3A52C8fa26FE6",

	asset: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
	trancheTokens: [
		"0xB5bb6A23096566c00652CBb3b8Ab8683Bfe3cBbe", // jrETH
		"0xbb62765f8f3cB9bd06a12636aF2cF7B7BF02350f", // mlETH
		"0xD3e5E6fa025D11b0F22b65DA16FA1d3F192B1752", // srETH
	],
};

export const MANDATE: Mandate = {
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

export const WAETH: EvmPoolContracts = {
	chain: "arbitrum",
	vault: "0x7cfcc8fc421D54b1Af2D224C14e929521f63B6A6",

	// Aave V3 wrapped WETH (ERC-4626); users wrap WETH before depositing.
	asset: "0x4cE13a79f45C1Be00BdABD38B764aC28C082704E",
	trancheTokens: [
		"0xfFF07484455d76af25Af163F3388Fea0b9E00e44", // jrwaETH
		"0x42306C1FeC6b7DD48298d6fED6ab938ca08c18C6", // mlwaETH
		"0xAa411fC7fc40a61E9d5d8510b3738b9eD06eEDb6", // srwaETH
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
