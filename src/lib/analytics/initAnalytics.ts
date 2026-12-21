import { setupMixpanel } from "./setupMixpanel.ts";
import { setAnalyticsReady } from "../../hooks/useMetricsTracker.ts";

export const initAnalytics = () => {
	setAnalyticsReady(setupMixpanel());
};
