import { useEffect, useState } from "react";
import { Logo } from "../Logo/Logo.tsx";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";
import css from "./Welcome.module.css";

// Shown once to first-time visitors; "1" in storage means it was dismissed.
const KEY = "resu.welcome.v1";

function alreadySeen(): boolean {
	try {
		return localStorage.getItem(KEY) === "1";
	} catch {
		// No storage (private mode, blocked cookies): don't trap the user behind
		// a screen we can't remember dismissing.
		return true;
	}
}

const POINTS = [
	{
		title: "Pick your risk",
		body: "Protected loses last, Aggressive loses first. Each tier shows its role and current rate before you deposit.",
	},
	{
		title: "See where the yield comes from",
		body: "Fixed yearly rates for Protected and Balanced, leveraged upside for Aggressive.",
	},
	{
		title: "Check everything yourself",
		body: "Funds stay in an audited vault with an immutable mandate. Rules and contract addresses are right on the page.",
	},
] as const;

export function Welcome() {
	const [open, setOpen] = useState(() => !alreadySeen());

	useEffect(() => {
		if (open) trackMetrics({ eventMessage: "Welcome shown" });
	}, [open]);

	if (!open) return null;

	const close = () => {
		try {
			localStorage.setItem(KEY, "1");
		} catch {
			// Ignore: the screen will simply show again next visit.
		}
		trackMetrics({ eventMessage: "Welcome dismissed" });
		setOpen(false);
	};

	return (
		<div
			className={css.overlay}
			role="dialog"
			aria-modal="true"
			aria-labelledby="welcome-title"
		>
			<div className={css.inner}>
				<Logo />
				<h1 id="welcome-title" className={css.title}>
					{t("Welcome to Resu")}
				</h1>
				<p className={css.lead}>
					{t("Earn yield on your assets inside Telegram — and choose how much risk you take.")}
				</p>
				<ol className={css.points}>
					{POINTS.map((p, i) => (
						<li key={p.title} className={css.point}>
							<span className={css.num} aria-hidden="true">
								{i + 1}
							</span>
							<span className={css.pointText}>
								<span className={css.pointTitle}>{t(p.title)}</span>
								<span className={css.pointBody}>{t(p.body)}</span>
							</span>
						</li>
					))}
				</ol>
				<button type="button" className={css.btn} onClick={close} autoFocus>
					{t("Start")}
				</button>
				<p className={css.hint}>{t("You can replay the tour anytime from the ? button.")}</p>
			</div>
		</div>
	);
}
