import type { Mandate } from "./config.ts";
import type { EvmPoolContracts } from "./evm.ts";

export const CONTRACTS: EvmPoolContracts = {
	chain: "monad",
	vault: "0x80669f196620597AC5740416CB85754761Ccb786",

	asset: "0x0c65A0BC65a5D819235B71F554D210D3F80E0852",
	trancheTokens: [
		"0xa639fB9C115E0C7f71119137e69080B6472526F9", // jraprMON
		"0x162507d813030eB5845e349787a8F040f1cc2F63", // mlaprMON
		"0xE078943a7C021b5d9ADCD94F2bC3A52C8fa26FE6", // sraprMON
	],
};

export const MANDATE: Mandate = {
	maxLossBps: 0,
	withdrawDelay: 86400,
	seniorFeeBps: 0,
	seniorFeeToMezzBps: 0,
	mezzFeeBps: 0,
	seniorRateBps: 700,
	mezzRateBps: 1200,
	weights: [35, 35, 30],

	minDeposit: (10n ** 18n * 10n).toString(),
};
