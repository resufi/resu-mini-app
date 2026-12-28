import { useEffect, useRef, useState } from "react";
import { TonConnectButton } from "@tonconnect/ui-react";
import { t } from "../../i18n/index.ts";
import {
	useWalletAuthContext,
	type WalletAuthContextValue,
} from "../../providers/WalletAuthProvider.tsx";
import { TonMark } from "../TonMark/TonMark.tsx";
import { CHAIN_BRAND } from "../../lib/chainBrand.ts";
import type { CSSProperties } from "react";
import { CHAINS, type ChainId } from "../../lib/chains.ts";
import css from "./NetworkControls.module.css";

function EvmMark({ size = 16 }: { size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
			<path fill="currentColor" d="M12 2.5 6.2 12.1 12 15.6l5.8-3.5L12 2.5Z" />
			<path fill="currentColor" opacity="0.62" d="M12 17.1 6.2 13.6 12 21.5l5.8-7.9L12 17.1Z" />
		</svg>
	);
}

function SolanaMark({ size = 16 }: { size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
			<defs>
				<linearGradient id="resu-solana-mark" x1="0" y1="24" x2="24" y2="0" gradientUnits="userSpaceOnUse">
					<stop offset="0" stopColor="#8f78c9" />
					<stop offset="1" stopColor="#5a9784" />
				</linearGradient>
			</defs>
			<path
				fill="url(#resu-solana-mark)"
				d="M6.44 16.79a.62.62 0 0 1 .42-.17h13.75c.27 0 .4.32.21.5l-2.72 2.68a.6.6 0 0 1-.42.17H3.93a.29.29 0 0 1-.21-.5l2.72-2.68z"
			/>
			<path
				fill="url(#resu-solana-mark)"
				d="M6.44 4.18a.62.62 0 0 1 .42-.18h13.75c.27 0 .4.32.21.5l-2.72 2.69a.6.6 0 0 1-.42.17H3.93a.29.29 0 0 1-.21-.5l2.72-2.68z"
			/>
			<path
				fill="url(#resu-solana-mark)"
				d="M18.61 10.44a.62.62 0 0 0-.42-.17H4.44a.29.29 0 0 0-.21.5l2.72 2.68c.11.11.26.17.42.17h13.75c.27 0 .4-.32.21-.5l-2.72-2.68z"
			/>
		</svg>
	);
}

/** Network mark exactly as the web app draws it on its connect button. */
function ChainMark({ chain }: { chain: ChainId }) {
	if (chain === "ton") return <TonMark size={16} />;
	if (chain === "solana") return <span className={css.solMark} aria-hidden="true" />;
	const brand = CHAIN_BRAND[chain];
	if (!brand) return null;
	if (brand.mono) {
		return (
			<span
				className={css.chainMask}
				aria-hidden="true"
				style={{ maskImage: `url(${brand.mark})`, WebkitMaskImage: `url(${brand.mark})` }}
			/>
		);
	}
	return <img className={css.chainMark} src={brand.mark} alt="" width={16} height={16} />;
}

/** TON keeps the TON Connect blue; other networks use their brand colours (Solana: --accent). */
function chainButton(chain: ChainId): { className: string; style?: CSSProperties } {
	if (chain === "ton") return { className: `${css.pill} ${css.ton}` };
	const brand = CHAIN_BRAND[chain];
	return {
		className: `${css.pill} ${css.chainBtn}`,
		style: brand ? ({ "--btn-bg": brand.bg, "--btn-fg": brand.fg } as CSSProperties) : undefined,
	};
}

/** Address on the pill, shortened like the web app: EVM 0x1234…abcd, others 4…4. */
const pillAddress = (chain: ChainId, a: string) =>
	chain === "ton" || chain === "solana" ? `${a.slice(0, 4)}…${a.slice(-4)}` : `${a.slice(0, 6)}…${a.slice(-4)}`;

function TelegramAuthButton({ auth, chain }: { auth: WalletAuthContextValue; chain: ChainId }) {
	if (auth.status === "unavailable") {
		return <TonConnectButton />;
	}

	if (auth.status === "authorized") {
		return null;
	}

	if (auth.status === "unauthorized") {
		return (
			<button
				type="button"
				{...chainButton(chain)}
				onClick={() => void auth.openAuthModal()}
			>
				<ChainMark chain={chain} />
				{t("Connect")}
			</button>
		);
	}

	if (auth.status === "error") {
		return (
			<button
				type="button"
				className={css.pill}
				title={auth.error.message}
				onClick={() => void auth.retry()}
			>
				{t("Retry")}
			</button>
		);
	}

	return (
		<button type="button" className={css.pill} disabled>
			{t("Connecting…")}
		</button>
	);
}

type CopyTarget = "ton" | "evm" | "sol";

async function writeClipboard(value: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(value);
		return true;
	} catch {
		// Clipboard can be blocked inside the Telegram webview.
		return false;
	}
}

function AuthorizedPills({
	auth,
	chain,
}: {
	auth: Extract<WalletAuthContextValue, { status: "authorized" }>;
	chain: ChainId;
}) {
	const [copied, setCopied] = useState<CopyTarget | null>(null);
	const [menu, setMenu] = useState(false);
	const wrapRef = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		if (!menu) return;
		function onKey(e: KeyboardEvent) {
			if (e.key === "Escape") setMenu(false);
		}
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [menu]);

	async function copy(target: CopyTarget, value: string) {
		const ok = await writeClipboard(value);
		if (!ok) return;
		setCopied(target);
		window.setTimeout(() => setCopied((c) => (c === target ? null : c)), 1500);
	}

	const rows: { key: CopyTarget; label: string; address: string | null; mark: React.ReactNode }[] = [
		{ key: "ton", label: "TON", address: auth.tonAddress, mark: <TonMark size={16} /> },
		{ key: "evm", label: "EVM", address: auth.evmAddress, mark: <EvmMark size={16} /> },
		{ key: "sol", label: "Solana", address: auth.solanaAddress, mark: <SolanaMark size={16} /> },
	];

	const current =
		chain === "ton"
			? rows[0]
			: chain === "solana"
				? rows[2]
				: { ...rows[1], label: CHAINS[chain].name };

	return (
		<span className={css.pairWrap} ref={wrapRef}>
			<span className={css.pair} data-tour="wallet">
				{/* One pill for the network of the pool in view, like the web app.
				    Tapping it opens the menu with every wallet and Disconnect. */}
				<button
					type="button"
					{...chainButton(chain)}
					title={current.address ? `${current.label} · ${current.address}` : t("Create wallet")}
					aria-haspopup="menu"
					aria-expanded={menu}
					onClick={() => setMenu((v) => !v)}
				>
					<ChainMark chain={chain} />
					{current.address ? (
						<span className="num">{pillAddress(chain, current.address)}</span>
					) : (
						<span className={css.createLabel}>{t("Create")}</span>
					)}
				</button>
			</span>

			{menu && (
				<>
					<div className={css.scrim} onClick={() => setMenu(false)} />
					<div className={css.menu} role="menu" aria-label={t("Wallets")}>
						<span className={css.menuTitle}>{t("Wallets")}</span>
						{rows.map((r) => (
							<button
								key={r.key}
								type="button"
								role="menuitem"
								className={`${css.menuRow} ${css[`row_${r.key}`]}`}
								title={r.address ? `${t("Copy address")} · ${r.address}` : t("Create wallet")}
								onClick={() =>
									r.address ? void copy(r.key, r.address) : auth.ensureKeystores()
								}
							>
								<span className={css.menuMark}>{r.mark}</span>
								<span className={css.menuText}>
									<span className={css.menuLabel}>{r.label}</span>
									{r.address && <span className={`${css.menuAddr} num`}>{r.address}</span>}
								</span>
								<span className={css.menuAction}>
									{r.address
										? copied === r.key
											? t("Copied")
											: t("Copy")
										: t("Create")}
								</span>
							</button>
						))}
						<span className={css.menuDivider} />
						<button
							type="button"
							role="menuitem"
							className={css.disconnect}
							onClick={() => {
								setMenu(false);
								void auth.logout();
							}}
						>
							{t("Disconnect wallet")}
						</button>
						<p className={css.menuNote}>
							{t("Disconnecting TON also disconnects the EVM and Solana wallets.")}
						</p>
					</div>
				</>
			)}
		</span>
	);
}

export function NetworkControls({ chain }: { chain: ChainId }) {
	const auth = useWalletAuthContext();

	// The mini app is TON-only: TON Connect is the only external wallet, in
	// Telegram and in a plain browser alike. The EVM and Solana wallets are
	// Crossmint embedded wallets tied to the TON Connect session.
	return (
		<span className={css.controls}>
			{auth.status === "authorized" ? (
				<AuthorizedPills auth={auth} chain={chain} />
			) : (
				<span className={css.wallet} data-tour="wallet">
					<TelegramAuthButton auth={auth} chain={chain} />
				</span>
			)}
		</span>
	);
}
