import { useState } from "react";
import { useWalletAuthContext } from "../../providers/WalletAuthProvider.tsx";
import type { EvmBridgeChain } from "../../lib/bridge.ts";
import { t } from "../../i18n/index.ts";
import { BridgeModal, type BridgeMode } from "./BridgeModal.tsx";
import css from "./Bridge.module.css";

function PlusIcon() {
	return (
		<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
			<path
				d="M12 5.5v13M5.5 12h13"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
			/>
		</svg>
	);
}

function UpIcon() {
	return (
		<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
			<path
				d="M12 18.5v-13M6.5 11 12 5.5 17.5 11"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/**
 * Cross-chain top-ups shown on the Profile page. They move USDT between TON
 * and the embedded EVM / Solana wallet — not into or out of a tranche, so they
 * are rendered as a list of routes rather than as Deposit / Withdraw tabs.
 */
export function BridgeActions({ onGoToChain }: { onGoToChain: (chain: EvmBridgeChain) => void }) {
	const auth = useWalletAuthContext();
	const [mode, setMode] = useState<BridgeMode | null>(null);

	if (auth.status === "unavailable") return null;

	function open(next: BridgeMode) {
		setMode(next);
		if (auth.status === "authorized") {
			if (!auth.evmAddress || (next === "withdraw" && !auth.evmReady)) auth.ensureKeystores();
		}
	}

	return (
		<>
			<div className={css.bridge}>
				<p className={css.lead}>{t("Deposit and withdraw between chains")}</p>
				<div className={css.routes}>
					<button type="button" className={css.route} onClick={() => open("deposit")}>
						<span className={css.routeIcon} aria-hidden="true">
							<PlusIcon />
						</span>
						<span className={css.routeTitle}>{t("Deposit")}</span>
						<span className={css.routeSub}>{t("USDT on TON → EVM / Solana wallet")}</span>
					</button>
					<button type="button" className={css.route} onClick={() => open("withdraw")}>
						<span className={css.routeIcon} aria-hidden="true">
							<UpIcon />
						</span>
						<span className={css.routeTitle}>{t("Withdraw")}</span>
						<span className={css.routeSub}>{t("USDT from EVM / Solana wallet → TON")}</span>
					</button>
				</div>
			</div>
			{mode && <BridgeModal mode={mode} onClose={() => setMode(null)} onGoToChain={onGoToChain} />}
		</>
	);
}
