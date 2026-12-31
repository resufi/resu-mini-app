import { useEffect, useRef, useState } from "react";
import { fetchPoints, fmtPoints, totalPointsOf } from "../../lib/points.ts";
import type { TierState } from "../../hooks/useTier.ts";
import { shortAddress } from "../../lib/format.ts";
import { useTonConnectUI } from "@tonconnect/ui-react";
import { useWalletAuthContext } from "../../providers/WalletAuthProvider.tsx";
import { TierBar } from "../TierBar/TierBar.tsx";
import css from "./Account.module.css";
import { t } from "../../i18n/index.ts";

const NAME_KEY = "resu_account_name";
const DEFAULT_NAME = "Account";

function readNames(): Record<string, string> {
	try {
		return JSON.parse(localStorage.getItem(NAME_KEY) ?? "{}") as Record<string, string>;
	} catch {
		return {};
	}
}

function writeName(address: string, name: string) {
	const all = readNames();
	if (name !== DEFAULT_NAME) all[address] = name;
	else delete all[address];
	try {
		localStorage.setItem(NAME_KEY, JSON.stringify(all));
	} catch {
	}
}

function AccountName({ address }: { address: string | null }) {
	const [name, setName] = useState(() => (address && readNames()[address]) || DEFAULT_NAME);
	const [editing, setEditing] = useState(false);
	const input = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (editing) input.current?.select();
	}, [editing]);

	function save(value: string) {
		const next = value.trim().slice(0, 32) || DEFAULT_NAME;
		setName(next);
		setEditing(false);
		if (address) writeName(address, next);
	}

	if (editing)
		return (
			<input
				ref={input}
				className={css.nameInput}
				defaultValue={name}
				maxLength={32}
				aria-label={t("Account name")}
				onBlur={(e) => save(e.currentTarget.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") save(e.currentTarget.value);
					if (e.key === "Escape") setEditing(false);
				}}
			/>
		);

	return (
		<h1 className={css.name}>
			{name === DEFAULT_NAME ? t(DEFAULT_NAME) : name}
			{address && (
				<button
					type="button"
					className={css.rename}
					aria-label={t("Rename account")}
					onClick={() => setEditing(true)}
				>
					<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
						<path
							d="M4 20h4L19 9l-4-4L4 16v4Zm9.5-13.5 4 4"
							fill="none"
							stroke="currentColor"
							strokeWidth="1.8"
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</svg>
				</button>
			)}
		</h1>
	);
}

export function TierCard({
	state,
	address,
	addresses,
}: {
	state: TierState;
	address: string | null;
	addresses?: string[];
}) {
	const pointAddresses = addresses ?? (address ? [address] : []);
	const key = pointAddresses.join(",");
	const [points, setPoints] = useState<number | null>(null);
	const [tonUI] = useTonConnectUI();
	const auth = useWalletAuthContext();
	const connect = () => {
		if (auth.status === "unauthorized") void auth.openAuthModal();
		else if (auth.status === "error") void auth.retry();
		else void tonUI.openModal();
	};
	useEffect(() => {
		const list = key ? key.split(",") : [];
		if (list.length === 0) return setPoints(null);
		let alive = true;
		const load = () => {
			void fetchPoints(list).then((d) => {
				if (alive) setPoints(totalPointsOf(d, list) ?? 0);
			});
		};
		load();
		const t = setInterval(load, 10_000);
		return () => {
			alive = false;
			clearInterval(t);
		};
	}, [key]);
	const balance =
		state.connected && state.deposited !== null
			? `$${state.deposited.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
			: "-";

	return (
		<section className={`${css.card} ${css.profile} ${css.wide}`} aria-label={t("Account")} data-tour="account">
			<div className={css.profileHead}>
				<div className={css.who}>
					<AccountName key={address ?? "none"} address={address} />
					<p className={css.sub}>
						{pointAddresses.length > 0 ? (
							<>
								{t("Signed in as")}{" "}
								{pointAddresses.map((a, i) => (
									<span key={a}>
										{i > 0 && " · "}
										<code className="num">{shortAddress(a)}</code>
									</span>
								))}
							</>
						) : (
							t("Connect a wallet to see your tier, positions and points.")
						)}
					</p>
				</div>
				<div className={css.stats}>
					<div className={css.balance}>
						<span className={css.cardTitle}>{t("Total balance")}</span>
						<span className={`${css.balanceValue} num`}>{balance}</span>
					</div>
					<div className={css.balance}>
						<span className={css.cardTitle}>{t("Points")}</span>
						<span className={`${css.balanceValue} ${css.pointsValue} num`}>
							{points === null ? "-" : fmtPoints(points)}
						</span>
					</div>
				</div>
			</div>

			<div className={css.tier}>
				<TierBar state={state} plain onConnect={connect} />
			</div>
		</section>
	);
}
