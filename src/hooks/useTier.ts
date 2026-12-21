import { useEffect, useState } from "react";
import { tierAt, type TierProgress } from "../lib/tiers.ts";

export type TierState = {
	/** Whether there is a wallet to show a tier for. */
	connected: boolean;
	/** Deposited value behind the tier, in USD. Null while unknown. */
	deposited: number | null;
	progress: TierProgress;
	loading: boolean;
};

/**
 * Demo mode: pretend a wallet is connected and has this much deposited.
 * Set to null to go back to the real wallet.
 */
const MOCK_DEPOSITED: number | null = null;

/**
 * Stand-in for the deposited total the protocol will report: swap this one
 * function for the real read and the bar starts showing live numbers.
 */
async function readDeposited(_address: string): Promise<number> {
	return 0;
}

export function useTier(address: string | null, known?: number | null): TierState {
	const [deposited, setDeposited] = useState<number | null>(null);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		if (MOCK_DEPOSITED !== null || !address) {
			setDeposited(null);
			setLoading(false);
			return;
		}

		let alive = true;
		setLoading(true);
		void readDeposited(address).then((value) => {
			if (!alive) return;
			setDeposited(value);
			setLoading(false);
		});

		return () => {
			alive = false;
		};
	}, [address]);

	if (known !== undefined && MOCK_DEPOSITED === null) {
		return {
			connected: address !== null,
			deposited: address ? known : null,
			progress: tierAt(known ?? 0),
			loading: address !== null && known === null,
		};
	}

	if (MOCK_DEPOSITED !== null) {
		return {
			connected: true,
			deposited: MOCK_DEPOSITED,
			progress: tierAt(MOCK_DEPOSITED),
			loading: false,
		};
	}

	return {
		connected: address !== null,
		deposited,
		progress: tierAt(deposited ?? 0),
		loading,
	};
}
