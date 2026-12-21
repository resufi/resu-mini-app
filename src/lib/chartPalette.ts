import { trackMetrics } from "../hooks/useMetricsTracker.ts";

export type ChartPaletteId = "standard" | "classic";

export const CHART_PALETTES: {
	id: ChartPaletteId;
	label: string;
	light: string[];
	dark: string[];
}[] = [
	{
		id: "standard",
		label: "Standard",
		light: ["var(--senior)", "var(--mezz)", "var(--junior)"],
		dark: ["var(--senior)", "var(--mezz)", "var(--junior)"],
	},
	{
		id: "classic",
		label: "Classic",
		light: ["#4b3a9e", "#8a5bff", "#c9a8ff"],
		dark: ["#c9b8ff", "#9b72ff", "#6b4fd8"],
	},
];

const KEY = "resu_chart_palette";

export function readChartPalette(): ChartPaletteId {
	try {
		return localStorage.getItem(KEY) === "classic" ? "classic" : "standard";
	} catch {
		return "standard";
	}
}

function apply(id: ChartPaletteId) {
	if (id === "classic") document.documentElement.dataset.chart = "classic";
	else delete document.documentElement.dataset.chart;
}

export function initChartPalette() {
	apply(readChartPalette());
}

export function setChartPalette(id: ChartPaletteId) {
	apply(id);
	try {
		localStorage.setItem(KEY, id);
	} catch {
	}
	window.dispatchEvent(new Event("resu-chart-palette"));
	trackMetrics({ eventMessage: "Chart palette switched", eventProperties: { palette: id } });
}
