import { useEffect, useMemo, type MouseEvent } from "react";

import { CHAPTERS, LEGAL, chapterBySlug, renderMarkdown } from "../../lib/docs.ts";
import { link, navigate, type Route } from "../../lib/route.ts";
import { Logo } from "../Logo/Logo.tsx";
import { ThemeToggle } from "../ThemeToggle/ThemeToggle.tsx";
import tour from "../TourButton/TourButton.module.css";
import css from "./Docs.module.css";
import { t } from "../../i18n/index.ts";
import { LangSwitch } from "../LangSwitch/LangSwitch.tsx";

const AUDIT_PDF = `${import.meta.env.BASE_URL}resu-pre-audit.pdf`;

type Props = { route: Extract<Route, { kind: "docs" | "terms" | "privacy" }> };

/**
 * Documentation and legal pages, laid out like a docs site: a persistent
 * sidebar with every chapter, and one readable article column. Everything is
 * reachable by plain path route, so back/forward and shared links work on any
 * host with SPA fallback.
 */
export function DocsPage({ route }: Props) {
	const chapter =
		route.kind === "docs" && route.slug ? chapterBySlug(route.slug) : undefined;

	const markdown =
		route.kind === "terms"
			? LEGAL.terms.source
			: route.kind === "privacy"
				? LEGAL.privacy.source
				: chapter?.source;

	const rendered = useMemo(
		() =>
			markdown
				? renderMarkdown(
						markdown
							.split("\n")
							.filter((l) => !/^\s*(←\s*)?\[[^\]]+\]\([^)]*\)\s*·.*(Back to index|Next:)/.test(l))
							.join("\n"),
					)
				: null,
		[markdown],
	);

	const title =
		route.kind === "terms"
			? LEGAL.terms.title
			: route.kind === "privacy"
				? LEGAL.privacy.title
				: chapter?.title;

	useEffect(() => {
		document.title = title
			? `${title} - Resu Docs`
			: t("Documentation - Resu");

		if (route.kind === "docs" && route.anchor) {
			// Some cross-links were written against shortened heading ids; fall
			// back to a suffix match so they still land on the right section.
			const el =
				document.getElementById(route.anchor) ??
				document.querySelector(`[id$="-${route.anchor}"]`);
			el?.scrollIntoView({ block: "start" });
		} else {
			window.scrollTo(0, 0);
		}
	}, [route, title]);

	function onArticleClick(e: MouseEvent<HTMLElement>) {
		const a = (e.target as HTMLElement).closest("a");
		if (!a) return;
		const href = a.getAttribute("href");
		if (!href || /^https?:\/\//.test(href)) return;

		const chapterLink = /^(\d\d-[a-z0-9-]+)\.md(?:#(.+))?$/.exec(href);
		if (chapterLink) {
			e.preventDefault();
			const [, slug, anchor] = chapterLink;
			navigate(anchor ? `/docs/${slug}/${anchor}` : `/docs/${slug}`);
			return;
		}

		if (href === "../README.md") {
			e.preventDefault();
			navigate("/docs");
			return;
		}

		// Old-style hash links still sitting in markdown.
		if (href.startsWith("#/")) {
			e.preventDefault();
			navigate(href.slice(1));
		}
	}

	const isIndex = route.kind === "docs" && !chapter;

	return (
		<div className={css.shell}>
			<header className={css.topbar}>
				<a className={css.brand} href={link("/")} aria-label={t("Resu app")}>
					<Logo />
					<span className={css.brandName}>Resu</span>
					<span className={css.brandSection}>{t("Docs")}</span>
				</a>
				<span className={css.actions}>
					<LangSwitch />
					<ThemeToggle />
					<a className={tour.button} href={link("/")} aria-label={t("Back to app")}>
						<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
							<path
								d="M19 12H5.5M11 6l-6 6 6 6"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.8"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
					</a>
				</span>
			</header>

			<div className={css.layout}>
				<aside className={css.sidebar}>
					<nav className={css.nav} aria-label={t("Documentation")}>
						<span className={css.navTitle}>{t("Documentation")}</span>
						<a
							className={`${css.navLink} ${isIndex ? css.navActive : ""}`}
							href={link("/docs")}
						>
							{t("Introduction")}
						</a>
						{CHAPTERS.map((c) => (
							<a
								key={c.slug}
								className={`${css.navLink} ${
									route.kind === "docs" && route.slug === c.slug
										? css.navActive
										: ""
								}`}
								href={link(`/docs/${c.slug}`)}
							>
								{c.title}
							</a>
						))}
					</nav>

					<nav className={`${css.nav} ${css.navLegal}`} aria-label={t("Legal")}>
						<span className={css.navTitle}>{t("Legal & security")}</span>
						<a
							className={`${css.navLink} ${route.kind === "terms" ? css.navActive : ""}`}
							href={link("/terms")}
						>
							{t("Terms of Service")}
						</a>
						<a
							className={`${css.navLink} ${route.kind === "privacy" ? css.navActive : ""}`}
							href={link("/privacy")}
						>
							{t("Privacy Policy")}
						</a>
						<a className={css.navLink} href={AUDIT_PDF} target="_blank" rel="noreferrer">
							{t("Pre-audit report")} <span className={css.ext}>PDF</span>
						</a>
					</nav>
				</aside>

				<main className={css.main}>
					{isIndex ? (
						<DocsIndex />
					) : rendered ? (
						<article
							className={css.prose}
							onClick={onArticleClick}
							dangerouslySetInnerHTML={{ __html: rendered.html }}
						/>
					) : (
						<DocsIndex />
					)}

					{chapter && <Pager slug={chapter.slug} />}

					<footer className={css.foot}>
						<span>© 2026 Resu</span>
						<a
							href="https://github.com/resufi"
							target="_blank"
							rel="noreferrer"
						>
							Source on GitHub
						</a>
					</footer>
				</main>
			</div>
		</div>
	);
}

function DocsIndex() {
	return (
		<>
			<div className={css.hero}>
				<span className={css.eyebrow}>{t("Documentation")}</span>
				<h1 className={css.heroTitle}>{t("Resu in full.")}</h1>
				<p className={css.heroText}>
					{t("Risk-grading for on-chain assets. One asset, three tiers that differ only in the order they take a loss - and the arithmetic behind every number the app shows. Start with the overview, or jump to whatever you need.")}
				</p>
			</div>

			<ol className={css.cards}>
				{CHAPTERS.map((c, i) => (
					<li key={c.slug}>
						<a className={css.card} href={link(`/docs/${c.slug}`)}>
							<span className={css.cardNo}>
								{String(i + 1).padStart(2, "0")}
							</span>
							<span className={css.cardBody}>
								<span className={css.cardTitle}>{c.title}</span>
								<span className={css.cardBlurb}>{c.blurb}</span>
							</span>
							<span className={css.cardArrow} aria-hidden="true">
								→
							</span>
						</a>
					</li>
				))}
			</ol>

			<div className={css.legalCards}>
				<a className={css.legalCard} href={link("/terms")}>
							{t("Terms of Service")}
						</a>
				<a className={css.legalCard} href={link("/privacy")}>
							{t("Privacy Policy")}
						</a>
				<a className={css.legalCard} href={AUDIT_PDF} target="_blank" rel="noreferrer">
					{t("Pre-audit report")} <span className={css.ext}>PDF</span>
				</a>
			</div>
		</>
	);
}

const ARROW_LEFT = "M19 12H5.5M11 6l-6 6 6 6";
const ARROW_RIGHT = "M5 12h13.5M13 6l6 6-6 6";

function Arrow({ d }: { d: string }) {
	return (
		<svg className={css.pagerArrow} width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
			<path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	);
}

function Pager({ slug }: { slug: string }) {
	const i = CHAPTERS.findIndex((c) => c.slug === slug);
	const prev = CHAPTERS[i - 1];
	const next = CHAPTERS[i + 1];
	return (
		<nav className={css.pager} aria-label={t("Chapters")}>
			{prev ? (
				<a className={css.pagerLink} href={link(`/docs/${prev.slug}`)}>
					<span className={css.pagerHint}>
						<Arrow d={ARROW_LEFT} /> {t("Previous")}
					</span>
					<span className={css.pagerTitle}>{prev.title}</span>
				</a>
			) : (
				<a className={css.pagerLink} href={link("/docs")}>
					<span className={css.pagerHint}>
						<Arrow d={ARROW_LEFT} /> {t("Back to")}
					</span>
					<span className={css.pagerTitle}>{t("Introduction")}</span>
				</a>
			)}
			{next && (
				<a className={`${css.pagerLink} ${css.pagerNext}`} href={link(`/docs/${next.slug}`)}>
					<span className={css.pagerHint}>
						{t("Next")} <Arrow d={ARROW_RIGHT} />
					</span>
					<span className={css.pagerTitle}>{next.title}</span>
				</a>
			)}
		</nav>
	);
}
