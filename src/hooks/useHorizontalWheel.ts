import { useEffect } from "react";

// Chip strips scroll sideways (overflow-x: auto), but a plain mouse wheel only
// sends deltaY, so on desktop they can't be scrolled without a trackpad.
// One listener for the whole app turns a vertical wheel over such a strip into
// horizontal scroll. Trackpads already send deltaX and are left alone.

function horizontalScroller(from: EventTarget | null): HTMLElement | null {
	let el = from instanceof Element ? (from as HTMLElement) : null;
	while (el && el !== document.body) {
		if (el.scrollWidth > el.clientWidth + 1) {
			const s = getComputedStyle(el);
			const x = s.overflowX === "auto" || s.overflowX === "scroll";
			const y = s.overflowY === "auto" || s.overflowY === "scroll";
			// Only pure horizontal strips; a box that scrolls vertically keeps the wheel.
			if (x && !(y && el.scrollHeight > el.clientHeight + 1)) return el;
		}
		el = el.parentElement;
	}
	return null;
}

export function useHorizontalWheel(): void {
	useEffect(() => {
		const onWheel = (e: WheelEvent) => {
			if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
			const el = horizontalScroller(e.target);
			if (!el) return;
			const max = el.scrollWidth - el.clientWidth;
			const atEdge = (e.deltaY < 0 && el.scrollLeft <= 0) || (e.deltaY > 0 && el.scrollLeft >= max - 1);
			// At the end of the strip let the page scroll on as usual.
			if (atEdge) return;
			e.preventDefault();
			el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
		};
		window.addEventListener("wheel", onWheel, { passive: false });
		return () => window.removeEventListener("wheel", onWheel);
	}, []);
}
