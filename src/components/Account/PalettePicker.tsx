import { useState } from "react";
import { useTheme } from "../../hooks/useTheme.ts";
import { CHART_PALETTES, readChartPalette, setChartPalette } from "../../lib/chartPalette.ts";
import chip from "../PoolControls/PoolControls.module.css";
import css from "./Account.module.css";
import { t } from "../../i18n/index.ts";

export function PalettePicker() {
	const theme = useTheme();
	const [on, setOn] = useState(readChartPalette);

	return (
		<div className={css.pools} role="radiogroup" aria-label={t("Chart colours")}>
			{CHART_PALETTES.map((o) => (
				<button
					key={o.id}
					type="button"
					role="radio"
					aria-checked={on === o.id}
					className={`${chip.block} ${on === o.id ? chip.on : ""}`}
					onClick={() => {
						setChartPalette(o.id);
						setOn(o.id);
					}}
				>
					<span className={css.swatches}>
						{o[theme].map((c) => (
							<i key={c} style={{ background: c }} />
						))}
					</span>
					{t(o.label)}
				</button>
			))}
		</div>
	);
}
