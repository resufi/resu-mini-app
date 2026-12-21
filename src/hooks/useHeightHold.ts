import { useCallback, useEffect, useRef } from "react";

export function useHeightHold() {
	const outer = useRef<HTMLDivElement>(null);
	const inner = useRef<HTMLDivElement>(null);
	const held = useRef(0);

	const release = useCallback(() => {
		const o = outer.current;
		const i = inner.current;
		if (!o || !i || held.current === 0) return;

		const extra = held.current - i.offsetHeight;
		const maxScroll =
			document.documentElement.scrollHeight - extra - window.innerHeight;
		if (extra > 0 && window.scrollY > maxScroll) return;

		held.current = 0;
		o.style.minHeight = "";
	}, []);

	const hold = useCallback(() => {
		const o = outer.current;
		const i = inner.current;
		if (!o || !i) return;
		held.current = Math.max(held.current, i.offsetHeight);
		o.style.minHeight = `${held.current}px`;
	}, []);

	useEffect(() => {
		const i = inner.current;
		window.addEventListener("scroll", release, { passive: true });
		const observer =
			typeof ResizeObserver === "undefined" ? null : new ResizeObserver(release);
		if (i && observer) observer.observe(i);
		return () => {
			window.removeEventListener("scroll", release);
			observer?.disconnect();
		};
	}, [release]);

	return { outer, inner, hold };
}
