import { useEffect, useState } from "react";
import { canonPointAddress } from "../../lib/points.ts";
import { shortAddress } from "../../lib/format.ts";
import { fetchPoints, entriesOf, fmtPoints, totalPointsOf, type PointsResult } from "../../lib/points.ts";
import css from "../DepositPanel/DepositPanel.module.css";
import { locale, t } from "../../i18n/index.ts";

export function PointsPanel({ addresses }: { addresses: string[] }) {
	const key = addresses.join(",");
	const [data, setData] = useState<PointsResult | null>(null);
	const [open, setOpen] = useState(false);

	useEffect(() => {
		const list = key ? key.split(",") : [];
		let alive = true;
		const load = () => {
			void fetchPoints(list).then((d) => {
				if (alive && d) setData(d);
			});
		};
		load();
		const t = setInterval(load, 10_000);
		return () => {
			alive = false;
			clearInterval(t);
		};
	}, [key]);

	if (!data || data.leaderboard.length === 0) return null;

	const mine = entriesOf(data, addresses);
	const total = totalPointsOf(data, addresses) ?? 0;
	const mineSet = new Set(mine.map((e) => canonPointAddress(e.address)));
	const top = data.leaderboard.slice(0, open ? 25 : 5);

	return (
		<section className={css.panel} data-tour="points">
			<header className={css.head}>
				<h2 className={css.title}>{t("Activity points")}</h2>
				<span className="num muted" style={{ fontSize: 13, cursor: "default", userSelect: "none" }}>{t("{count} holders", { count: data.holders })}</span>
			</header>

			<p className="small muted" style={{ marginBottom: 10 }}>
				{t("Earn points for value held over time - Aggressive ×3, Balanced ×2, Protected ×1. Points go toward the future $RESU allocation.")}
			</p>

			{mine.length > 0 ? (
				<div style={{ marginBottom: 12 }}>
					{mine.length > 1 && (
						<div
							className={css.balance}
							style={{ display: "flex", justifyContent: "space-between", padding: "10px 12px", marginBottom: 6 }}
						>
							<span>{t("You · all wallets")}</span>
							<b className="num">{t("{points} pts", { points: fmtPoints(total) })}</b>
						</div>
					)}
					{mine.map((e) => (
						<div
							key={e.address}
							className={css.balance}
							style={{ display: "flex", justifyContent: "space-between", padding: "10px 12px", marginBottom: 6 }}
						>
							<span>
								{mine.length > 1 ? <code>{shortAddress(e.address)}</code> : t("You")} · <b>#{e.rank}</b>
							</span>
							<b className="num">{t("{points} pts", { points: fmtPoints(e.points) })}</b>
						</div>
					))}
				</div>
			) : (
				<p className="small muted" style={{ marginBottom: 12 }}>
					{addresses.length
						? t("No points yet - deposit into a pool or basket to start earning.")
						: t("Connect a wallet to see your points.")}
				</p>
			)}

			<ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
				{top.map((e) => {
					const isMine = mineSet.has(canonPointAddress(e.address));
					return (
						<li
							key={e.address}
							style={{
								display: "flex",
								justifyContent: "space-between",
								padding: "6px 2px",
								fontWeight: isMine ? 700 : 400,
								opacity: isMine ? 1 : 0.85,
							}}
						>
							<span className="small">
								#{e.rank} <code>{shortAddress(e.address)}</code>
							</span>
							<span className="num small">{fmtPoints(e.points)}</span>
						</li>
					);
				})}
			</ol>

			{data.leaderboard.length > 5 && (
				<button
					type="button"
					className={css.balance}
					onClick={() => setOpen((v) => !v)}
					style={{ marginTop: 8, padding: "4px 10px" }}
				>
					{open ? t("Show less") : t("Show top 25")}
				</button>
			)}

			{data.generatedAt && (
				<p className={css.gas}>{t("Updated {time}.", { time: new Date(data.generatedAt).toLocaleString(locale()) })}</p>
			)}
		</section>
	);
}
