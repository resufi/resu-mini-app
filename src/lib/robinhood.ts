import type { Mandate } from "./config.ts";
import type { EvmPoolContracts } from "./evm.ts";

export const CONTRACTS: EvmPoolContracts = {
	chain: "robinhood",
	vault: "0xa639fB9C115E0C7f71119137e69080B6472526F9",

	asset: "0x117cc2133c37B721F49dE2A7a74833232B3B4C0C",
	trancheTokens: [
		"0x162507d813030eB5845e349787a8F040f1cc2F63", // jrSPY
		"0xE078943a7C021b5d9ADCD94F2bC3A52C8fa26FE6", // mlSPY
		"0xB5bb6A23096566c00652CBb3b8Ab8683Bfe3cBbe", // srSPY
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
	weights: [20, 20, 60],

	minDeposit: (10n ** 18n * 10n).toString(),
};
