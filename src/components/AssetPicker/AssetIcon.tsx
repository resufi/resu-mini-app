import type { CSSProperties } from "react";
import type { ChainId } from "../../lib/chains.ts";
import { CHAIN_BRAND } from "../../lib/chainBrand.ts";
import { TonMark } from "../TonMark/TonMark.tsx";
import tstonLogo from "../../icons/tokens/tston.png";
import tsusdeLogo from "../../icons/tokens/tsusde.png";
import jitosolLogo from "../../icons/tokens/jitosol.png";
import devsolLogo from "../../icons/tokens/devsol.png";
import usdcLogo from "../../icons/tokens/usdc.png";
import aprmonLogo from "../../icons/tokens/aprmon.png";
import cbbtcLogo from "../../icons/tokens/cbbtc.png";
import spyLogo from "../../icons/tokens/spy.png";
import wethLogo from "../../icons/tokens/weth.png";
import aaveLogo from "../../icons/tokens/aave.png";
import msftLogo from "../../icons/tokens/msft.png";
import nvdaLogo from "../../icons/tokens/nvda.png";
import css from "./AssetIcon.module.css";

type TokenBrand = {
	src: string;
	/** Circle behind the logo, shown where the artwork has transparent margins. */
	bg: string;
	/** Keep the whole artwork visible instead of cropping it to the circle. */
	contain?: boolean;
	/** Extra protocol mark next to the chain badge (e.g. Aave on wrapped tokens). */
	tag?: string;
};

const TOKEN_BRAND: Record<string, TokenBrand> = {
	tsTON: { src: tstonLogo, bg: "#0098ea" },
	tsUSDe: { src: tsusdeLogo, bg: "#ffffff" },
	JitoSOL: { src: jitosolLogo, bg: "#5ba57c" },
	devSOL: { src: devsolLogo, bg: "#14151a" },
	USDC: { src: usdcLogo, bg: "#2775ca" },
	aprMON: { src: aprmonLogo, bg: "#7b4ff2" },
	cbBTC: { src: cbbtcLogo, bg: "#ffffff" },
	SPY: { src: spyLogo, bg: "#00e8a2" },
	WETH: { src: wethLogo, bg: "transparent" },
	// waETH is Aave's wrapped WETH: WETH logo plus the Aave mark.
	waETH: { src: wethLogo, bg: "transparent", tag: aaveLogo },
	MSFT: { src: msftLogo, bg: "#ffffff" },
	NVDA: { src: nvdaLogo, bg: "#76b900" },
};

const TON_BRAND = { bg: "#0098ea", fg: "#ffffff" };
const SOLANA_BRAND = { bg: "#14151a", fg: "#ffffff" };

function SolanaMark({ size }: { size: number }) {
	return (
		<svg viewBox="0 -43 397.7 397.7" width={size} height={size} aria-hidden="true">
			<path
				fill="currentColor"
				d="M64.6 237.9c2.4-2.4 5.7-3.8 9.2-3.8h317.4c5.8 0 8.7 7 4.6 11.1l-62.7 62.7c-2.4 2.4-5.7 3.8-9.2 3.8H6.5c-5.8 0-8.7-7-4.6-11.1l62.7-62.7z"
			/>
			<path
				fill="currentColor"
				d="M64.6 3.8C67.1 1.4 70.4 0 73.8 0h317.4c5.8 0 8.7 7 4.6 11.1l-62.7 62.7c-2.4 2.4-5.7 3.8-9.2 3.8H6.5c-5.8 0-8.7-7-4.6-11.1L64.6 3.8z"
			/>
			<path
				fill="currentColor"
				d="M333.1 120.1c-2.4-2.4-5.7-3.8-9.2-3.8H6.5c-5.8 0-8.7 7-4.6 11.1l62.7 62.7c2.4 2.4 5.7 3.8 9.2 3.8h317.4c5.8 0 8.7-7 4.6-11.1l-62.7-62.7z"
			/>
		</svg>
	);
}

/** Mark size that leaves an even margin, so the mark lands on whole pixels in the middle of the dot. */
function markSize(dot: number, ratio: number): number {
	const m = Math.round(dot * ratio);
	return (dot - m) % 2 === 0 ? m : m + 1;
}

/** Small round chain mark: the badge that sits on the corner of an asset icon. */
export function ChainDot({ chain, size = 16 }: { chain: ChainId; size?: number }) {
	const evm = CHAIN_BRAND[chain];
	const brand = chain === "ton" ? TON_BRAND : chain === "solana" ? SOLANA_BRAND : evm;

	let mark = null;
	if (chain === "ton") {
		mark = <TonMark size={markSize(size, 0.6)} />;
	} else if (chain === "solana") {
		mark = <SolanaMark size={markSize(size, 0.54)} />;
	} else if (evm?.mono) {
		mark = (
			<span
				className={css.maskMark}
				aria-hidden="true"
				style={{ width: markSize(size, 0.6), height: markSize(size, 0.6), maskImage: `url(${evm.mark})`, WebkitMaskImage: `url(${evm.mark})` }}
			/>
		);
	} else if (evm) {
		const m = markSize(size, 0.62);
		mark = <img className={css.imgMark} src={evm.mark} alt="" width={m} height={m} />;
	}

	return (
		<span
			className={css.chainDot}
			style={{ width: size, height: size, background: brand?.bg, color: brand?.fg }}
			aria-hidden="true"
		>
			{mark}
		</span>
	);
}

/** Large asset circle; its chain badge, plus any protocol mark, overlap in the bottom-right corner. */
export function AssetIcon({
	asset,
	chain,
	size = 40,
}: {
	asset: string;
	chain?: ChainId;
	size?: number;
}) {
	const brand = TOKEN_BRAND[asset];
	const badge = Math.max(10, Math.round(size * 0.44));

	return (
		<span
			className={css.asset}
			style={{
				width: size,
				height: size,
				background: brand?.bg ?? "var(--raise)",
				fontSize: Math.round(size * 0.42),
			}}
			aria-hidden="true"
		>
			{brand ? (
				<img
					className={`${css.logo} ${brand.contain ? css.contain : ""}`}
					src={brand.src}
					alt=""
					width={size}
					height={size}
				/>
			) : (
				<span className={css.glyph}>{asset.slice(0, 1).toUpperCase()}</span>
			)}
			{(chain || brand?.tag) && (
				<span
					className={css.badges}
					style={{ "--badge": `${badge}px` } as CSSProperties}
				>
					{brand?.tag && (
						<span className={css.badge}>
							<img className={css.tagImg} src={brand.tag} alt="" />
						</span>
					)}
					{chain && (
						<span className={css.badge}>
							<ChainDot chain={chain} size={badge} />
						</span>
					)}
				</span>
			)}
		</span>
	);
}
