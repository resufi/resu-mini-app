import { useEffect, useRef } from "react";
import { trackMetrics } from "./useMetricsTracker.ts";

export const useTrackPageTime = (
	pageName: string,
	parameters?: Record<string, unknown> | null,
) => {
	const startRef = useRef<number | null>(null);

	useEffect(() => {
		if (parameters === null) return;

		const flush = () => {
			if (startRef.current === null) return;
			trackMetrics({
				eventMessage: `Time on ${pageName}`,
				screen_title: pageName,
				eventProperties: { duration_ms: Date.now() - startRef.current, ...parameters },
			});
			startRef.current = null;
		};
		const onVisibility = () => {
			if (document.visibilityState === "hidden") flush();
			else startRef.current = Date.now();
		};

		startRef.current = document.visibilityState === "visible" ? Date.now() : null;
		document.addEventListener("visibilitychange", onVisibility);
		window.addEventListener("pagehide", flush);
		return () => {
			document.removeEventListener("visibilitychange", onVisibility);
			window.removeEventListener("pagehide", flush);
			flush();
		};
	}, [pageName, parameters]);
};
