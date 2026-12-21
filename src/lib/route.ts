import { useEffect, useMemo, useState } from "react";

export type Route =
	| { kind: "app" }
	| { kind: "docs"; slug?: string; anchor?: string }
	| { kind: "terms" }
	| { kind: "privacy" }
	| { kind: "account" };

/**
 * The app has no router; documentation and legal pages live under hash
 * routes so a static deploy on any host can serve them without rewrites.
 *
 *   #/docs                    → documentation index
 *   #/docs/03-math            → a chapter
 *   #/docs/03-math/<anchor>   → a section inside a chapter
 *   #/terms, #/privacy        → legal pages
 *   #/account                 → personal account
 */
export function parseRoute(hash: string): Route {
	const path = hash.replace(/^#/, "");

	if (path === "/terms" || path === "/terms/") return { kind: "terms" };
	if (path === "/privacy" || path === "/privacy/") return { kind: "privacy" };
	if (path === "/account" || path === "/account/") return { kind: "account" };

	const m = /^\/docs(?:\/([a-z0-9-]+))?(?:\/([a-z0-9-]+))?\/?$/.exec(path);
	if (m) return { kind: "docs", slug: m[1], anchor: m[2] };

	return { kind: "app" };
}

export function useRoute(): Route {
	const [hash, setHash] = useState(() =>
		typeof location === "undefined" ? "" : location.hash,
	);

	useEffect(() => {
		const onHash = () => setHash(location.hash);
		window.addEventListener("hashchange", onHash);
		return () => window.removeEventListener("hashchange", onHash);
	}, []);

	return useMemo(() => parseRoute(hash), [hash]);
}
