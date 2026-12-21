import { useEffect, useState, type ReactNode } from "react";
import { useTonConnectUI } from "@tonconnect/ui-react";
import type { useSolanaWallet } from "../../hooks/useSolanaWallet.ts";
import type { EvmWallet } from "../../hooks/useEvmWallet.ts";
import { CHAINS, type ChainId } from "../../lib/chains.ts";
import { CHAIN_BRAND } from "../../lib/chainBrand.ts";
import { EVM_CHAINS } from "../../lib/evm.ts";
import { POOLS } from "../../lib/pools.ts";
import { shortAddress } from "../../lib/format.ts";
import { rememberAddress } from "../../lib/addressMemory.ts";
import { SolanaConnect } from "../SolanaConnect/SolanaConnect.tsx";
import { EvmConnect } from "../EvmConnect/EvmConnect.tsx";
import css from "./Account.module.css";
import { t } from "../../i18n/index.ts";

const TON_BRAND = { bg: "#0098ea", fg: "#ffffff" };
const SOLANA_BRAND = { bg: "#14151a", fg: "#ffffff" };

const TonMark = ({ size = 18 }: { size?: number }) => (
	<svg viewBox="4 4 16 16" width={size} height={size} aria-hidden="true">
		<path
			d="M6.2 5h11.6c1.1 0 1.8 1.2 1.2 2.1L12.9 17.8a1 1 0 0 1-1.8 0L5 7.1C4.4 6.2 5.1 5 6.2 5Zm5 1.8H7.1l4.1 7.4V6.8Zm1.6 0v7.4l4.1-7.4h-4.1Z"
			fill="currentColor"
		/>
	</svg>
);

function brandOf(chain: ChainId) {
	return chain === "ton" ? TON_BRAND : chain === "solana" ? SOLANA_BRAND : CHAIN_BRAND[chain];
}

function ChainTile({ chain }: { chain: ChainId }) {
	const brand = brandOf(chain);
	const evm = CHAIN_BRAND[chain];

	let mark: ReactNode = null;
	if (chain === "ton") mark = <TonMark />;
	else if (chain === "solana") mark = <span className={css.solMark} aria-hidden="true" />;
	else if (evm?.mono)
		mark = (
			<span
				className={css.maskMark}
				aria-hidden="true"
				style={{ maskImage: `url(${evm.mark})`, WebkitMaskImage: `url(${evm.mark})` }}
			/>
		);
	else if (evm) mark = <img className={css.imgMark} src={evm.mark} alt="" width={20} height={20} />;

	return (
		<span
			className={css.walletMark}
			style={{ background: brand?.bg, color: brand?.fg }}
			aria-hidden="true"
		>
			{mark}
		</span>
	);
}

type Props = {
	ton: string | null;
	solana: ReturnType<typeof useSolanaWallet>;
	evm: EvmWallet;
};

const ORDER: ChainId[] = ["solana", "base", "robinhood", "hyperevm", "arbitrum", "monad", "ton"];
const LIVE = new Set(POOLS.filter((p) => p.deployed).map((p) => p.chain));

const ROWS = [...ORDER.filter((c) => LIVE.has(c)), ...[...LIVE].filter((c) => !ORDER.includes(c))].map((id) => ({
	id,
	name: CHAINS[id].name,
	pools: POOLS.filter((p) => p.deployed && p.chain === id).map((p) => p.label),
}));

export function WalletsCard({ ton, solana, evm }: Props) {
	const [tonUI] = useTonConnectUI();
	const [copied, setCopied] = useState<string | null>(null);

	const addressOf = (id: ChainId) =>
		id === "ton" ? ton : id === "solana" ? solana.address : id in EVM_CHAINS ? evm.address : null;

	function connectFor(id: ChainId): ReactNode {
		if (id === "ton")
			return (
				<button
					type="button"
					className={css.connect}
					style={{ background: TON_BRAND.bg, color: TON_BRAND.fg }}
					onClick={() => void tonUI.openModal()}
				>
					<TonMark size={13} />
					{t("Connect Wallet")}
				</button>
			);
		if (id === "solana")
			return (
				<span className={css.connectSlot}>
					<SolanaConnect wallet={solana} />
				</span>
			);
		return (
			<span className={css.connectSlot}>
				<EvmConnect wallet={evm} chain={id} />
			</span>
		);
	}

	const [menu, setMenu] = useState<ChainId | null>(null);

	useEffect(() => {
		if (!menu) return;
		const close = (e: Event) => {
			if (e instanceof KeyboardEvent && e.key !== "Escape") return;
			if (e.target instanceof Element && e.target.closest(`.${css.menuWrap}`)) return;
			setMenu(null);
		};
		document.addEventListener("pointerdown", close);
		document.addEventListener("keydown", close);
		return () => {
			document.removeEventListener("pointerdown", close);
			document.removeEventListener("keydown", close);
		};
	}, [menu]);

	async function disconnect(id: ChainId) {
		if (id === "ton") {
			await tonUI.disconnect();
			rememberAddress("ton", null);
		} else if (id === "solana") await solana.disconnect();
		else await evm.disconnect();
	}

	const count = ROWS.filter((r) => addressOf(r.id)).length;

	async function copy(id: string, value: string) {
		try {
			await navigator.clipboard.writeText(value);
			setCopied(id);
			setTimeout(() => setCopied((c) => (c === id ? null : c)), 1400);
		} catch {
		}
	}

	return (
		<section className={`${css.card} ${css.wide}`} aria-label={t("Wallets")}>
			<header className={css.cardHead}>
				<h2 className={css.cardTitle}>{t("Wallets")}</h2>
				<span className={`${css.count} num`}>
					{count}/{ROWS.length} networks connected
				</span>
			</header>

			<ul className={css.wallets}>
				{ROWS.map((r) => {
					const address = addressOf(r.id);
					return (
						<li key={r.id} className={`${css.wallet} ${address ? css.walletOn : ""}`}>
							<ChainTile chain={r.id} />
							<span className={css.walletText}>
								<span className={css.walletName}>
									{r.name}
								</span>
								<span className={css.walletHint}>{r.pools.join(", ")}</span>
							</span>
							{address ? (
								<span className={css.menuWrap}>
									<button
										type="button"
										className={`${css.addrChip} num`}
										style={{ background: brandOf(r.id)?.bg, color: brandOf(r.id)?.fg }}
										aria-haspopup="menu"
										aria-expanded={menu === r.id}
										onClick={() => setMenu((m) => (m === r.id ? null : r.id))}
									>
										{copied === r.id ? t("Copied") : shortAddress(address)}
										<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
											<path
												d="m6 9 6 6 6-6"
												fill="none"
												stroke="currentColor"
												strokeWidth="2"
												strokeLinecap="round"
												strokeLinejoin="round"
											/>
										</svg>
									</button>
									{menu === r.id && (
										<span className={css.menu} role="menu">
											<button
												type="button"
												role="menuitem"
												className={css.menuItem}
												onClick={() => {
													setMenu(null);
													void copy(r.id, address);
												}}
											>
												{t("Copy address")}
											</button>
											<button
												type="button"
												role="menuitem"
												className={`${css.menuItem} ${css.menuDanger}`}
												onClick={() => {
													setMenu(null);
													void disconnect(r.id);
												}}
											>
												{t("Disconnect")}
											</button>
										</span>
									)}
								</span>
							) : (
								connectFor(r.id)
							)}
						</li>
					);
				})}
			</ul>
		</section>
	);
}
