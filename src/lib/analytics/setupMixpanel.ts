import mixpanel, { type Config } from "mixpanel-browser/dist/mixpanel-core.cjs.js";
import { env } from "../env.ts";
import { isTelegram, tg } from "../telegram.ts";

const MIXPANEL_TOKEN = env("VITE_MIXPANEL_TOKEN");

export const ANALYTICS_ENABLED =
	!!MIXPANEL_TOKEN && (!import.meta.env.DEV || env("VITE_ANALYTICS_IN_DEV") === "true");

/**
 * Super properties that split Telegram mini app traffic from the web.
 * Sent with every event. The Telegram fields come from initDataUnsafe, which
 * is not signature-checked: fine for analytics, never for identity.
 */
export const platformProps = (): Record<string, string | boolean> => {
	const app = tg();
	if (!app || !isTelegram()) return { platform: "web" };
	const props: Record<string, string | boolean> = {
		platform: "telegram",
		tg_client: app.platform,
		tg_version: app.version,
	};
	const start = app.initDataUnsafe?.start_param;
	if (start) props.tg_start_param = start;
	const premium = app.initDataUnsafe?.user?.is_premium;
	if (premium !== undefined) props.tg_is_premium = premium;
	return props;
};

export const setupMixpanel = (): boolean => {
	if (!MIXPANEL_TOKEN) {
		if (!import.meta.env.DEV) console.warn("VITE_MIXPANEL_TOKEN is not set: analytics are off");
		return false;
	}
	if (!ANALYTICS_ENABLED) return false;

	mixpanel.init(MIXPANEL_TOKEN, {
		api_host: "https://api-eu.mixpanel.com",
		debug: import.meta.env.DEV,
		stop_utm_persistence: true,
		autocapture: { pageview: false, click: false },
	} as Partial<Config>);
	mixpanel.register({ source: "app", ...platformProps() });
	return true;
};

export const setupMixpanelUser = (address: string, chain: string) => {
	if (!ANALYTICS_ENABLED) return;
	try {
		if (mixpanel.get_distinct_id() !== address) mixpanel.identify(address);
		mixpanel.people.set({ wallet: address, chain });
		mixpanel.people.union({ chains: [chain] });
		// Lets a cohort be "ever used the mini app" vs "web only".
		mixpanel.people.union({ platforms: [String(platformProps().platform)] });
	} catch (error) {
		console.error("[analytics] identify failed:", error);
	}
};

export const resetMixpanelUser = () => {
	if (!ANALYTICS_ENABLED) return;
	try {
		mixpanel.reset();
	} catch {
	}
};
