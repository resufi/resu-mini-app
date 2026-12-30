import type { CSSProperties, ReactNode } from "react";
import type { ChainId } from "../../lib/chains.ts";
import { fmtAmount, parseAmount, amountInput } from "../../lib/format.ts";
import { t } from "../../i18n/index.ts";
import { AssetIcon } from "../AssetPicker/AssetIcon.tsx";
import type { PanelStatus } from "./types.ts";
import css from "./DepositHero.module.css";

export type { PanelHandle, PanelStatus } from "./types.ts";

export type PickerInfo = {
	asset: string;
	chain: ChainId;
	chainName: string;
	tierId: number;
	tierName: string;
	rate: string;
	onPick: () => void;
};

/**
 * Replaces the wallet-driven submit button while the wallet is not ready yet:
 * "Connect Wallet", "Retry", or the next setup step. When set, the form stays
 * visible and only the button changes.
 */
export type PrimaryAction = {
	label: string;
	disabled?: boolean;
	onClick?: () => void;
};

type Props = {
	tab: "deposit" | "withdraw";
	onTab: (tab: "deposit" | "withdraw") => void;
	amountLabel: string;
	symbol: string;
	raw: string;
	onRawChange: (value: string) => void;
	status: PanelStatus | null;
	showForm: boolean;
	balanceLabel: string;
	balanceText: string;
	topUpOpen: boolean;
	onTopUp?: () => void;
	primary?: PrimaryAction | null;
	onSubmit: () => void;
	summary: { label: string; value: string }[];
	note?: string | null;
	children?: ReactNode;
	extra?: ReactNode;
};

export function PickerButton({ picker }: { picker: PickerInfo }) {
	return (
		<button
			type="button"
			className={css.pick}
			data-tour="picker"
			aria-label={t("Change asset or tier")}
			onClick={picker.onPick}
		>
			<AssetIcon asset={picker.asset} chain={picker.chain} size={40} />
			<span className={css.pickText}>
				<span className={css.t}>
					{picker.asset} · {picker.chainName}
				</span>
				<span className={css.s}>{t("Tap to change asset")}</span>
			</span>
			<span className={css.ch}>{t("Change")} ⌄</span>
		</button>
	);
}

export function DepositHero({
	tab,
	onTab,
	amountLabel,
	symbol,
	raw,
	onRawChange,
	status,
	showForm,
	balanceLabel,
	balanceText,
	topUpOpen,
	onTopUp,
	primary,
	onSubmit,
	summary,
	note,
	children,
	extra,
}: Props) {
	const bal = status?.balance ?? null;
	const dec = status?.decimals ?? 18n;
	const amount = showForm && raw && bal !== null ? parseAmount(raw, dec) : null;
	const pct =
		bal !== null && bal > 0n && amount !== null
			? Math.min(100, Number((amount * 100n) / bal))
			: 0;
	const sliderOff = !showForm || !bal || bal === 0n || !!status?.busy;

	function onSlide(value: number) {
		if (bal === null) return;
		if (value <= 0) {
			onRawChange("");
			return;
		}
		onRawChange(
			fmtAmount((bal * BigInt(value)) / 100n, Number(dec), dec).replace(/[\s,]/g, ""),
		);
	}

	return (
		<>
			<section className={`${css.hero} ${showForm ? "" : css.compact}`}>
				<div className={css.tabs} role="tablist">
					<button
						type="button"
						role="tab"
						aria-selected={tab === "deposit"}
						className={`${css.tab} ${tab === "deposit" ? css.tabOn : ""}`}
						onClick={() => onTab("deposit")}
					>
						{t("Deposit funds")}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={tab === "withdraw"}
						className={`${css.tab} ${tab === "withdraw" ? css.tabOn : ""}`}
						onClick={() => onTab("withdraw")}
					>
						{t("Withdraw funds")}
					</button>
				</div>

				{showForm && (
					<>
						<label className={css.lbl} htmlFor="hero-amount">
							{amountLabel}
						</label>
						<div className={css.amt}>
							<input
								id="hero-amount"
								className={`${css.input} num`}
								style={{ width: `${Math.max(raw.length, 1)}ch` }}
								inputMode="decimal"
								autoComplete="off"
								placeholder="0"
								value={raw}
								onChange={(e) => onRawChange(amountInput(e.target.value))}
							/>
							<small>{symbol}</small>
						</div>

						<div className={css.slider}>
							<div className={css.track} />
							<div
								className={css.fill}
								style={{ "--pct": pct } as CSSProperties}
							/>
							<div
								className={css.thumb}
								style={{ "--pct": pct } as CSSProperties}
							/>
							<input
								className={css.range}
								type="range"
								min={0}
								max={100}
								step={1}
								value={pct}
								disabled={sliderOff}
								aria-label={t("Amount slider")}
								onChange={(e) => onSlide(Number(e.target.value))}
							/>
						</div>

						<div className={css.bal}>
							<span>
								{balanceLabel} <b>{balanceText}</b>
							</span>
							{status?.canTopUp && onTopUp && (
								<button
									type="button"
									className={css.topup}
									aria-expanded={topUpOpen}
									onClick={onTopUp}
								>
									{topUpOpen ? t("Hide top-up") : t("Top up wallet")}{" "}
									{topUpOpen ? "⌃" : "⌄"}
								</button>
							)}
						</div>

						{children}
					</>
				)}
			</section>

			{showForm && (
				<>
					{primary ? (
						<button
							type="button"
							className={css.btn}
							disabled={!!primary.disabled}
							onClick={primary.onClick}
						>
							{primary.label}
						</button>
					) : (
						<button
							type="button"
							className={css.btn}
							disabled={!status || status.disabled}
							onClick={onSubmit}
						>
							{status?.label &&
							status.label !== t("Deposit") &&
							status.label !== t("Withdraw")
								? status.label
								: tab === "deposit"
									? t("Deposit funds")
									: t("Withdraw funds")}
						</button>
					)}

					<div className={css.rows}>
						{summary.map((row) => (
							<div key={row.label} className={css.r}>
								<span>{row.label}</span>
								<b>{row.value}</b>
							</div>
						))}
					</div>

					{note && <p className={css.note}>{note}</p>}
				</>
			)}

			{extra}
		</>
	);
}
