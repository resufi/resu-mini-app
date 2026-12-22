import { useEffect, useMemo, useState } from "react";

export type Route =
	| { kind: "app"; pool?: string }
	| { kind: "docs"; slug?: string; anchor?: string }
	| { kind: "terms" }
	| { kind: "privacy" }
	| { kind: "account" };

/** Deployment prefix: "/" on the main domain, "/<repo>/" on GitHub Pages. */
function basePrefix(): string {
	const base =
		typeof import.meta.env === "object" && import.meta.env
			? import.meta.env.BASE_URL
			: "/";
	return base.endsWith("/") ? base : `${base}/`;
}

function stripBase(pathname: string): string {
	const base = basePrefix();
	if (!pathname.startsWith(base)) return pathname;
	return `/${pathname.slice(base.length)}`;
}

/** In-app URL for a route path, e.g. link("/base-cbbtc"). */
export function link(path: string): string {
	return basePrefix() + path.replace(/^\/+/, "");
}

/**
 * The app uses plain path routes (History API), so links have no "#":
 *
 *   /docs                    → documentation index
 *   /docs/03-math            → a chapter (also /docs/03-math#<anchor>)
 *   /docs/03-math/<anchor>   → a section inside a chapter
 *   /terms, /privacy         → legal pages
 *   /account                 → personal account
 *   /base-cbbtc              → the app opened on a specific pool
 *
 * Old hash links (#/docs, #/base-cbbtc) are still understood and get
 * rewritten to the clean form on load.
 */
export function parseRoute(pathname: string, hash = ""): Route {
	let path = pathname;
	const legacy = hash.startsWith("#/") ? hash.slice(1) : "";
	let anchorFromHash = "";
	if (legacy) {
		path = legacy;
	} else if (hash.length > 1 && hash.startsWith("#")) {
		anchorFromHash = hash.slice(1);
	}

	path = stripBase(path).replace(/\/+$/, "") || "/";

	if (path === "/terms") return { kind: "terms" };
	if (path === "/privacy") return { kind: "privacy" };
	if (path === "/account") return { kind: "account" };

	const docs = /^\/docs(?:\/([a-z0-9-]+))?(?:\/([a-z0-9-]+))?$/.exec(path);
	if (docs)
		return {
			kind: "docs",
			slug: docs[1],
			anchor: docs[2] ?? (anchorFromHash || undefined),
		};

	const pool = /^\/([a-z0-9-]+)$/.exec(path);
	if (pool) return { kind: "app", pool: pool[1] };

	return { kind: "app" };
}

/** Move within the app without a reload, keeping the URL free of "#". */
export function navigate(path: string, opts: { replace?: boolean } = {}): void {
	if (typeof window === "undefined") return;
	const url = link(path);
	if (location.pathname + location.search + location.hash === url) return;
	if (opts.replace) history.replaceState(null, "", url);
	else history.pushState(null, "", url);
	window.dispatchEvent(new PopStateEvent("popstate"));
}

/**
 * Let internal <a href="/..."> links navigate in place instead of triggering
 * a full page reload. Modifier clicks (new tab) and external links are left
 * to the browser.
 */
export function installLinkInterceptor(): void {
	if (typeof document === "undefined") return;
	document.addEventListener("click", (e) => {
		if (e.defaultPrevented || e.button !== 0) return;
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
		if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
		const href = a.getAttribute("href") ?? "";
		if (!href.startsWith("/") || href.startsWith("//")) return;
		const url = new URL(a.href, location.href);
		if (url.origin !== location.origin) return;
		const path = stripBase(url.pathname);
		if (basePrefix() !== "/" && path === url.pathname) return;
		const hash = url.hash === "#/" ? "" : url.hash;
		e.preventDefault();
		navigate(path + url.search + hash);
	});
}

function snapshot() {
	return typeof location === "undefined"
		? { path: "", hash: "" }
		: { path: location.pathname, hash: location.hash };
}

export function useRoute(): Route {
	const [loc, setLoc] = useState(snapshot);

	useEffect(() => {
		const onChange = () => setLoc(snapshot());
		window.addEventListener("popstate", onChange);
		window.addEventListener("hashchange", onChange);
		return () => {
			window.removeEventListener("popstate", onChange);
			window.removeEventListener("hashchange", onChange);
		};
	}, []);

	return useMemo(() => parseRoute(loc.path, loc.hash), [loc]);
}
