import { useEffect } from "react";
import { useTonWallet } from "@tonconnect/ui-react";
import { setMetricsUser, trackMetrics } from "./useMetricsTracker.ts";
import { resetMixpanelUser, setupMixpanelUser } from "../lib/analytics/setupMixpanel.ts";
import type { useSolanaWallet } from "./useSolanaWallet.ts";
import type { EvmWallet } from "./useEvmWallet.ts";

type Link = { network: string; address: string | null; wallet: string | null };

const seen = new Map<string, Link>();
let identified: string | null = null;

export const useAnalyticsUser = ({
	solana,
	evm,
	evmNetwork,
}: {
	solana: ReturnType<typeof useSolanaWallet>;
	evm: EvmWallet;
	evmNetwork: string;
}) => {
	const ton = useTonWallet();
	const tonAddress = ton?.account.address ?? null;
	const tonName =
		ton && "appName" in ton ? String(ton.appName) : (ton?.device.appName ?? null);
	const solName = solana.entries.find((e) => e.id === solana.remembered)?.name ?? solana.remembered;
	const evmName = evm.entries.find((e) => e.id === evm.remembered)?.name ?? evm.remembered;

	useEffect(() => {
		const links: Link[] = [
			{ network: "ton", address: tonAddress, wallet: tonName },
			{ network: "solana", address: solana.address, wallet: solName },
			{ network: "evm", address: evm.address, wallet: evmName },
		];

		for (const link of links) {
			const before = seen.get(link.network);
			if ((before?.address ?? null) === link.address) continue;
			seen.set(link.network, link);

			const chain = link.network === "evm" ? evmNetwork : link.network;
			if (link.address) {
				trackMetrics({
					eventMessage: "Wallet connected",
					chain,
					user_id: link.address,
					eventProperties: { wallet: link.wallet, address: link.address },
				});
			} else if (before?.address) {
				trackMetrics({
					eventMessage: "Wallet disconnected",
					chain,
					user_id: before.address,
					eventProperties: { wallet: before.wallet, address: before.address },
				});
			}
		}

		const primary = links.find((l) => l.address);
		if (primary?.address && primary.address !== identified) {
			identified = primary.address;
			setMetricsUser(primary.address);
			setupMixpanelUser(primary.address, primary.network);
		} else if (!primary && identified) {
			identified = null;
			setMetricsUser(null);
			resetMixpanelUser();
		}
	}, [tonAddress, tonName, solana.address, solName, evm.address, evmName, evmNetwork]);
};
