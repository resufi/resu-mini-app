import { marked } from "marked";

import overview from "../docs/01-overview.md?raw";
import howItWorks from "../docs/02-how-it-works.md?raw";
import math from "../docs/03-math.md?raw";
import economics from "../docs/04-economics-and-token.md?raw";
import chains from "../docs/05-chains.md?raw";
import deployments from "../docs/06-deployments.md?raw";
import limits from "../docs/07-limits.md?raw";
import baskets from "../docs/08-baskets-and-zap.md?raw";
import terms from "../docs/legal/terms.md?raw";
import privacy from "../docs/legal/privacy.md?raw";

export type Chapter = {
	slug: string;
	title: string;
	blurb: string;
	source: string;
};

/** The eight chapters of the documentation, in reading order. */
export const CHAPTERS: Chapter[] = [
	{
		slug: "01-overview",
		title: "Overview",
		blurb: "The idea in plain language, with worked examples.",
		source: overview,
	},
	{
		slug: "02-how-it-works",
		title: "How it works",
		blurb: "Tier tokens, the loss waterfall and the two economic models.",
		source: howItWorks,
	},
	{
		slug: "03-math",
		title: "Math",
		blurb: "Every formula behind a tier's yield, with real data.",
		source: math,
	},
	{
		slug: "04-economics-and-token",
		title: "Economics & token",
		blurb: "Where the yield comes from and how the protocol earns.",
		source: economics,
	},
	{
		slug: "05-chains",
		title: "Chains",
		blurb: "The seven networks Resu lives on and how each is priced.",
		source: chains,
	},
	{
		slug: "06-deployments",
		title: "Deployments",
		blurb: "Vault, registry and tier addresses for every pool.",
		source: deployments,
	},
	{
		slug: "07-limits",
		title: "Limits",
		blurb: "What the protocol does not do - the honest boundaries.",
		source: limits,
	},
	{
		slug: "08-baskets-and-zap",
		title: "Baskets & zap",
		blurb: "One-click profiles, index baskets and paying with USDC.",
		source: baskets,
	},
];

export const LEGAL = {
	terms: { title: "Terms of Service", source: terms },
	privacy: { title: "Privacy Policy", source: privacy },
} as const;

export function chapterBySlug(slug: string): Chapter | undefined {
	return CHAPTERS.find((c) => c.slug === slug);
}

function slugify(text: string): string {
	return text
		.toLowerCase()
		.trim()
		.replace(/[^\w\s-]/g, "")
		.replace(/\s+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "");
}

export type Rendered = { html: string; anchors: string[] };

/**
 * Render trusted first-party markdown to HTML.
 *
 * The docs live in the repo, so there is no untrusted input here. Headings get
 * ids so the in-page links between chapters keep working, and external links
 * open in a new tab.
 */
export function renderMarkdown(markdown: string): Rendered {
	const raw = marked.parse(markdown, { gfm: true, async: false }) as string;
	const doc = new DOMParser().parseFromString(raw, "text/html");

	const anchors: string[] = [];

	for (const heading of doc.querySelectorAll("h1, h2, h3, h4")) {
		const text = heading.textContent ?? "";
		const id = heading.id || slugify(text);
		if (!id) continue;
		heading.id = id;
		anchors.push(id);
	}

	for (const link of doc.querySelectorAll("a[href]")) {
		const href = link.getAttribute("href") ?? "";
		if (/^https?:\/\//.test(href)) {
			link.setAttribute("target", "_blank");
			link.setAttribute("rel", "noreferrer");
		}
	}

	return { html: doc.body.innerHTML, anchors };
}
