import { useEffect } from "react";
import { trackMetrics } from "./useMetricsTracker.ts";

export type AnalyticsEvent = {
	event_type: string;
	event_properties?: Record<string, unknown>;
};

export const useTrackerOnMount = (event?: AnalyticsEvent) => {
	useEffect(() => {
		if (!event) return;
		trackMetrics({ eventMessage: event.event_type, eventProperties: event.event_properties });
	}, [event]);
};
