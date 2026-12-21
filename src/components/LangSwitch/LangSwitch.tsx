import { useEffect, useRef, useState } from "react";
import { LANGS, setLang, t, useLang } from "../../i18n/index.ts";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import toggle from "../ThemeToggle/ThemeToggle.module.css";
import css from "./LangSwitch.module.css";

export function LangSwitch() {
	const lang = useLang();
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		if (!open) return;
		const close = (e: Event) => {
			if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node))
				setOpen(false);
		};
		document.addEventListener("pointerdown", close);
		document.addEventListener("keydown", close);
		return () => {
			document.removeEventListener("pointerdown", close);
			document.removeEventListener("keydown", close);
		};
	}, [open]);

	return (
		<span ref={root} className={css.wrap}>
			<button
				type="button"
				className={toggle.toggle}
				aria-label={t("Language")}
				aria-haspopup="menu"
				aria-expanded={open}
				onClick={() => setOpen((v) => !v)}
			>
				<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
					<circle cx="12" cy="12" r="9" />
					<path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" />
				</svg>
			</button>
			{open && (
				<span className={css.menu} role="menu">
					{LANGS.map((l) => (
						<button
							key={l.id}
							type="button"
							role="menuitemradio"
							aria-checked={l.id === lang}
							className={`${css.item} ${l.id === lang ? css.on : ""}`}
							onClick={() => {
								setOpen(false);
								if (l.id === lang) return;
								setLang(l.id);
								trackMetrics({ eventMessage: "Language switched", eventProperties: { language: l.id } });
							}}
						>
							<span>{l.label}</span>
							<span className={css.code}>{l.short}</span>
						</button>
					))}
				</span>
			)}
		</span>
	);
}
