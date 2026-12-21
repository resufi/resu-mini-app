import { useLayoutEffect, useRef, useState } from "react";
import type { CategoryId } from "../../lib/categories.ts";
import { CATEGORIES } from "../../lib/categories.ts";
import css from "./CategoryGrid.module.css";
import { t } from "../../i18n/index.ts";

type Props = {
	active: CategoryId;
	onPick: (id: CategoryId) => void;
};

type Box = { x: number; y: number; w: number; h: number };

export function CategoryGrid({ active, onPick }: Props) {
	const track = useRef<HTMLDivElement>(null);
	const [box, setBox] = useState<Box | null>(null);
	const [ready, setReady] = useState(false);

	useLayoutEffect(() => {
		const root = track.current;
		if (!root) return;

		const measure = () => {
			const el = root.querySelector<HTMLElement>('[aria-checked="true"]');
			if (!el) return;
			setBox({
				x: el.offsetLeft,
				y: el.offsetTop,
				w: el.offsetWidth,
				h: el.offsetHeight,
			});
		};

		measure();
		if (typeof ResizeObserver === "undefined") {
			window.addEventListener("resize", measure);
			return () => window.removeEventListener("resize", measure);
		}
		const observer = new ResizeObserver(measure);
		observer.observe(root);
		return () => observer.disconnect();
	}, [active]);

	useLayoutEffect(() => {
		if (!box || ready) return;
		const frame = requestAnimationFrame(() => setReady(true));
		return () => cancelAnimationFrame(frame);
	}, [box, ready]);

	return (
		<div
			ref={track}
			className={css.track}
			role="radiogroup"
			aria-label={t("Asset type")}
			data-tour="categories"
		>
			{box && (
				<span
					className={`${css.thumb} ${ready ? css.moving : ""}`}
					aria-hidden="true"
					style={{
						width: box.w,
						height: box.h,
						transform: `translate(${box.x}px, ${box.y}px)`,
					}}
				/>
			)}

			{CATEGORIES.map((c) => (
				<button
					key={c.id}
					type="button"
					role="radio"
					className={`${css.item} ${active === c.id ? css.on : ""}`}
					aria-checked={active === c.id}
					onClick={() => onPick(c.id)}
				>
					{t(c.label)}
				</button>
			))}
		</div>
	);
}
