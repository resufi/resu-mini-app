import { useState } from "react";
import { useWalletAuthContext } from "../../providers/WalletAuthProvider.tsx";
import type { EvmBridgeChain } from "../../lib/bridge.ts";
import { t } from "../../i18n/index.ts";
import { BridgeModal, type BridgeMode } from "./BridgeModal.tsx";
import css from "./Bridge.module.css";

export function BridgeActions({ onGoToChain }: { onGoToChain: (chain: EvmBridgeChain) => void }) {
	const auth = useWalletAuthContext();
	const [mode, setMode] = useState<BridgeMode | null>(null);

	if (auth.status === "unavailable") return null;

	async function open(next: BridgeMode) {
		if (auth.status === "unauthorized") {
			setMode(next);
			await auth.openAuthModal();
			return;
		}
		setMode(next);
		if (auth.status === "authorized") {
			if (!auth.evmAddress || (next === "withdraw" && !auth.unlocked)) auth.ensureKeystores();
		}
	}

	return (
		<>
			<div className={css.actions}>
				<button type="button" className={css.action} onClick={() => void open("deposit")}>
					{t("Deposit")}
				</button>
				<button
					type="button"
					className={`${css.action} ${css.actionGhost}`}
					onClick={() => void open("withdraw")}
				>
					{t("Withdraw")}
				</button>
			</div>
			{mode && <BridgeModal mode={mode} onClose={() => setMode(null)} onGoToChain={onGoToChain} />}
		</>
	);
}
