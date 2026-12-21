import { useCallback, useEffect, useState } from "react";
import type { EChartsCoreOption } from "echarts/core";
import { TRANCHES } from "../../lib/config.ts";
import type { Pool } from "../../lib/pools.ts";
import type { ProtocolData } from "../../hooks/useProtocol.ts";
import { readYieldHistory, type YieldPoint } from "../../lib/history.ts";
import { annualised, readSharePrices, recordSharePrice } from "../../lib/sharePrice.ts";
import { trancheApy } from "../Waterfall/Waterfall.tsx";
import { EChart, type Palette } from "./EChart.tsx";
import css from "./Charts.module.css";
import { locale, t } from "../../i18n/index.ts";

const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
const ORDER = [2, 1, 0];

export const dateLabel = (t: number) =>
	new Date(t).toLocaleDateString(locale(), { month: "short", day: "numeric" });

type Props = { pool: Pool; data: ProtocolData; decimals: number; asset: string };

export function PoolCharts({ pool, data, decimals, asset }: Props) {
	return (
		<section className={css.row} aria-label={t("Pool charts")}>
			<YieldCard pool={pool} data={data} />
			<MixCard data={data} decimals={decimals} asset={asset} />
		</section>
	);
}

function axisBase(p: Palette) {
	return {
		axisLine: { lineStyle: { color: p.line } },
		axisTick: { show: false },
		axisLabel: { color: p.muted, fontFamily: p.mono, fontSize: 11 },
		splitLine: { lineStyle: { color: p.line, type: "dashed" as const, opacity: 0.6 } },
	};
}

function tooltip(p: Palette) {
	return {
		trigger: "axis" as const,
		backgroundColor: p.bg,
		borderColor: p.line,
		textStyle: { color: p.fg, fontFamily: p.sans, fontSize: 12 },
		axisPointer: { type: "line" as const, lineStyle: { color: p.brand, opacity: 0.6 } },
	};
}

const RANGES = [
	{ id: "1m", label: "1M", days: 30 },
	{ id: "3m", label: "3M", days: 90 },
	{ id: "1y", label: "1Y", days: 365 },
	{ id: "all", label: "All", days: 0 },
] as const;

function YieldCard({ pool, data }: { pool: Pool; data: ProtocolData }) {
	const [history, setHistory] = useState<YieldPoint[] | null | undefined>(undefined);
	const [range, setRange] = useState<(typeof RANGES)[number]["id"]>("3m");

	useEffect(() => {
		let alive = true;
		setHistory(undefined);
		void readYieldHistory(pool).then((h) => alive && setHistory(h));
		return () => {
			alive = false;
		};
	}, [pool]);

	const m = pool.mandate;
	const coupon = pool.kind === "coupon";

	const jr = data.tranches[0];
	const jrPrice = jr.totalShares > 0n ? Number(jr.totalAssets) / Number(jr.totalShares) : 0;
	const [prices, setPrices] = useState(() => readSharePrices(pool.id));
	useEffect(() => {
		if (!coupon || !jrPrice) return;
		recordSharePrice(pool.id, jrPrice);
		setPrices(readSharePrices(pool.id));
	}, [coupon, pool.id, jrPrice]);

	const build = useCallback(
		(p: Palette): EChartsCoreOption => {
			const days = RANGES.find((r) => r.id === range)!.days;
			const now = Date.now();
			const from = days ? now - days * 864e5 : 0;

			let series: { name: string; color: string; points: [number, number][]; base?: boolean }[];

			if (coupon) {
				const span = days || 365;
				const xs = Array.from({ length: 31 }, (_, i) => now - span * 864e5 + (i * span * 864e5) / 30);
				series = [
					{ id: 2, bps: m.seniorRateBps ?? 0 },
					{ id: 1, bps: m.mezzRateBps ?? 0 },
				].map((s) => ({
					name: TRANCHES[s.id].name,
					color: p.tranche[s.id],
					points: xs.map((x) => [x, s.bps / 10000] as [number, number]),
				}));
				const jrPts = annualised(prices, from);
				if (jrPts.length) series.push({ name: TRANCHES[0].name, color: p.tranche[0], points: jrPts });
			} else {
				const pts = (history ?? []).filter((h) => h.t >= from);
				series = [
					{ name: t("Base yield"), color: p.muted, base: true, points: pts.map((h) => [h.t, h.apy] as [number, number]) },
					...ORDER.map((id) => ({
						name: TRANCHES[id].name,
						color: p.tranche[id],
						points: pts
							.map((h) => [h.t, trancheApy(id, m, data.tranches, h.apy)] as [number, number | null])
							.filter((x): x is [number, number] => x[1] !== null),
					})),
				].filter((s) => s.points.length);
			}

			return {
				animationDuration: 600,
				animationEasing: "cubicOut",
				grid: { left: 8, right: 8, top: 36, bottom: 8, containLabel: true },
				legend: {
					top: 0,
					left: 0,
					icon: "roundRect",
					itemWidth: 10,
					itemHeight: 4,
					textStyle: { color: p.muted, fontSize: 12, fontFamily: p.sans },
				},
				tooltip: {
					...tooltip(p),
					valueFormatter: (v: unknown) => (typeof v === "number" ? pct(v) : "-"),
				},
				xAxis: {
					type: "time",
					...axisBase(p),
					splitNumber: window.innerWidth < 560 ? 3 : 5,
					splitLine: { show: false },
					axisLabel: { ...axisBase(p).axisLabel, hideOverlap: true, formatter: dateLabel },
				},
				yAxis: {
					type: "value",
					scale: true,
					...axisBase(p),
					axisLine: { show: false },
					axisLabel: { ...axisBase(p).axisLabel, formatter: (v: number) => `${(v * 100).toFixed(1)}%` },
				},
				dataZoom: [{ type: "inside", throttle: 30 }],
				series: series.map((s) => ({
					name: s.name,
					type: "line",
					data: s.points,
					showSymbol: false,
					smooth: 0.3,
					lineStyle: { width: s.base ? 1.2 : 2, color: s.color, type: s.base ? "dashed" : "solid" },
					itemStyle: { color: s.color },
					emphasis: { focus: "series" },
					areaStyle: s.base
						? undefined
						: {
								opacity: 1,
								color: {
									type: "linear",
									x: 0,
									y: 0,
									x2: 0,
									y2: 1,
									colorStops: [
										{ offset: 0, color: `${s.color}33` },
										{ offset: 1, color: `${s.color}00` },
									],
								},
							},
				})),
			};
		},
		[coupon, history, range, m, data.tranches, prices],
	);

	const empty = !coupon && history === null;

	return (
		<article className={css.card}>
			<header className={css.head}>
				<h3 className={css.title}>{t("Yield over time")}</h3>
				{(
					<div
						className={css.ranges}
						role="group"
						aria-label={t("Range")}
						style={empty ? { visibility: "hidden" } : undefined}
					>
						{RANGES.map((r) => (
							<button
								key={r.id}
								type="button"
								className={`${css.range} ${range === r.id ? css.rangeOn : ""}`}
								aria-pressed={range === r.id}
								onClick={() => setRange(r.id)}
							>
								{t(r.label)}
							</button>
						))}
					</div>
				)}
			</header>
			{empty ? (
				<div className={css.emptyBox} style={{ height: 260 }}>
					<p className={css.note}>{t("No public yield history for {asset} yet.", { asset: pool.asset })}</p>
				</div>
			) : history === undefined && !coupon ? (
				<div className={css.loading} style={{ height: 260 }} />
			) : (
				<EChart build={build} label={t("{pool} yield over time", { pool: pool.label })} />
			)}
			<p className={css.foot}>
				{empty
					? t("The chart appears once a public source tracks this asset.")
					: coupon
					? prices.length && annualised(prices, 0).length
						? t("Protected and Balanced earn a fixed rate; Aggressive is its annualised share-price move, recorded in this browser.")
							: t("Protected and Balanced earn a fixed rate; Aggressive takes the price move. Its line appears after a day of readings in this browser.")
						: t("Tier rates are derived from the base yield at today's deposit mix. Source: DeFiLlama.")}
			</p>
		</article>
	);
}

function MixCard({ data, decimals, asset }: { data: ProtocolData; decimals: number; asset: string }) {
	const values = ORDER.map((id) => Number(data.tranches[id].totalAssets) / 10 ** decimals);
	return <TrancheDonut title={t("Deposits by tier")} values={values} unit={asset} caption={t("{asset} pooled", { asset })} />;
}

export function TrancheDonut({
	title,
	values,
	unit,
	caption,
}: {
	title: string;
	values: number[];
	unit: string;
	caption: string;
}) {
	const asset = unit;
	const total = values.reduce((a, b) => a + b, 0);
	const fmt = (v: number) =>
		v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 0 : 2 });

	const build = useCallback(
		(p: Palette): EChartsCoreOption => ({
			animationDuration: 700,
			animationEasing: "cubicOut",
			tooltip: {
				trigger: "item",
				backgroundColor: p.bg,
				borderColor: p.line,
				textStyle: { color: p.fg, fontFamily: p.sans, fontSize: 12 },
				formatter: (i: { name: string; value: number; percent: number }) =>
					`${i.name}<br/><b>${fmt(i.value)} ${asset}</b> · ${i.percent.toFixed(1)}%`,
			},
			graphic: [
				{
					type: "text",
					left: "center",
					top: "42%",
					style: {
						text: total ? fmt(total) : "0",
						fill: p.fg,
						font: `500 22px ${p.mono}`,
						align: "center",
					},
				},
				{
					type: "text",
					left: "center",
					top: "54%",
					style: { text: caption, fill: p.muted, font: `12px ${p.sans}`, align: "center" },
				},
			],
			series: [
				{
					type: "pie",
					radius: ["58%", "80%"],
					padAngle: total ? 2 : 0,
					itemStyle: { borderRadius: 6 },
					label: { show: false },
					emphasis: { scale: true, scaleSize: 6 },
					data: total
						? ORDER.map((id, i) => ({
								name: TRANCHES[id].name,
								value: values[i],
								itemStyle: { color: p.tranche[id] },
							}))
						: [{ name: t("Empty"), value: 1, itemStyle: { color: p.line }, tooltip: { show: false } }],
				},
			],
		}),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[values.join(","), asset, caption],
	);

	return (
		<article className={css.card}>
			<header className={css.head}>
				<h3 className={css.title}>{title}</h3>
			</header>
			<EChart build={build} label={t("Deposits split across tiers")} />
			<ul className={css.legend}>
				{ORDER.map((id, i) => (
					<li key={id}>
						<span className={css.dot} style={{ background: `var(--chart-${TRANCHES[id].key === "mezzanine" ? "mezz" : TRANCHES[id].key})` }} />
						<span>{TRANCHES[id].name}</span>
						<span className={`${css.val} num`}>
							{total ? `${((values[i] / total) * 100).toFixed(1)}%` : "-"}
						</span>
					</li>
				))}
			</ul>
		</article>
	);
}
