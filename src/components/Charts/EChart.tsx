import { useEffect, useRef, useState } from "react";
import { useLang } from "../../i18n/index.ts";
import * as echarts from "echarts/core";
import { LineChart, PieChart, BarChart } from "echarts/charts";
import {
	GridComponent,
	TooltipComponent,
	LegendComponent,
	DataZoomComponent,
	MarkLineComponent,
	GraphicComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";
import { useTheme } from "../../hooks/useTheme.ts";
import css from "./Charts.module.css";

echarts.use([
	LineChart,
	PieChart,
	BarChart,
	GridComponent,
	TooltipComponent,
	LegendComponent,
	DataZoomComponent,
	MarkLineComponent,
	GraphicComponent,
	CanvasRenderer,
]);

export type Palette = {
	fg: string;
	muted: string;
	line: string;
	bg: string;
	brand: string;
	tranche: [string, string, string];
	mono: string;
	sans: string;
};

export function readPalette(): Palette {
	const s = getComputedStyle(document.documentElement);
	const v = (name: string) => s.getPropertyValue(name).trim();
	return {
		fg: v("--fg"),
		muted: v("--muted"),
		line: v("--line"),
		bg: v("--bg"),
		brand: v("--brand-vivid") || v("--brand"),
		tranche: [v("--chart-junior"), v("--chart-mezz"), v("--chart-senior")],
		mono: v("--mono"),
		sans: getComputedStyle(document.body).fontFamily,
	};
}

type Props = {
	build: (p: Palette) => EChartsCoreOption;
	height?: number;
	label: string;
};

export function EChart({ build, height = 260, label }: Props) {
	const lang = useLang();
	const el = useRef<HTMLDivElement>(null);
	const chart = useRef<echarts.ECharts | null>(null);
	const theme = useTheme();
	const [palette, setPalette] = useState(0);

	useEffect(() => {
		const bump = () => setPalette((n) => n + 1);
		window.addEventListener("resu-chart-palette", bump);
		return () => window.removeEventListener("resu-chart-palette", bump);
	}, []);

	useEffect(() => {
		if (!el.current) return;
		const c = echarts.init(el.current, undefined, { renderer: "canvas" });
		chart.current = c;
		const ro =
			typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => c.resize());
		ro?.observe(el.current);
		const onResize = () => c.resize();
		window.addEventListener("resize", onResize);
		return () => {
			ro?.disconnect();
			window.removeEventListener("resize", onResize);
			c.dispose();
			chart.current = null;
		};
	}, []);

	useEffect(() => {
		chart.current?.setOption(build(readPalette()), { notMerge: true });
	}, [build, theme, palette, lang]);

	return (
		<div
			ref={el}
			className={css.canvas}
			style={{ height }}
			role="img"
			aria-label={label}
		/>
	);
}
