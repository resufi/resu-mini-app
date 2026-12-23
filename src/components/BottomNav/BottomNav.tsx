import { t } from "../../i18n/index.ts";
import { link } from "../../lib/route.ts";
import { haptic } from "../../lib/telegram.ts";
import css from "./BottomNav.module.css";

type Kind = "app" | "account";

function HomeIcon() {
	return (
		<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
			<path
				d="M3.8 10.4 12 3.8l8.2 6.6v9.1a.9.9 0 0 1-.9.9h-4.6v-5.4H9.3v5.4H4.7a.9.9 0 0 1-.9-.9v-9.1Z"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.7"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

function ProfileIcon() {
	return (
		<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
			<circle cx="12" cy="8" r="3.9" fill="none" stroke="currentColor" strokeWidth="1.7" />
			<path
				d="M4.4 20.6c.9-4.1 4-6.4 7.6-6.4s6.7 2.3 7.6 6.4"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.7"
				strokeLinecap="round"
			/>
		</svg>
	);
}

/** Floating bottom tab bar of the mini app: Home and Profile only. */
export function BottomNav({ active }: { active: Kind }) {
	return (
		<nav className={css.nav} aria-label={t("Main navigation")}>
			<a
				className={`${css.tab} ${active === "app" ? css.on : ""}`}
				href={link("/")}
				aria-current={active === "app" ? "page" : undefined}
				onClick={() => haptic("light")}
			>
				<HomeIcon />
				<span>{t("Home")}</span>
			</a>
			<a
				className={`${css.tab} ${active === "account" ? css.on : ""}`}
				href={link("/account")}
				aria-current={active === "account" ? "page" : undefined}
				onClick={() => haptic("light")}
			>
				<ProfileIcon />
				<span>{t("Profile")}</span>
			</a>
		</nav>
	);
}
