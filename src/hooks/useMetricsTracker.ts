import mixpanel from "mixpanel-browser/dist/mixpanel-core.cjs.js";
import { env } from "../lib/env.ts";
import { ANALYTICS_ENABLED } from "../lib/analytics/setupMixpanel.ts";

interface IUseMetricsTrackerArgs {
	eventMessage: string;
	screen_title?: string;
	user_id?: string;
	chain?: string;
	pool_id?: string;
	pool_name?: string;
	eventProperties?: Record<string, unknown>;
}

interface QueuedEvent {
	args: IUseMetricsTrackerArgs;
	timestamp: number;
}

const ENVIRONMENT = env("VITE_NETWORK") ?? "mainnet";
const EVENT_TTL = 15_000;

let currentUserId: string | undefined;
let isAnalyticsReady = false;
const eventQueue: QueuedEvent[] = [];

export const setAnalyticsReady = (ready: boolean) => {
	isAnalyticsReady = ready;
	if (ready) flushQueue();
};

export const setMetricsUser = (userId: string | null) => {
	currentUserId = userId ?? undefined;
};

const sendEvent = (args: IUseMetricsTrackerArgs) => {
	const { user_id = currentUserId, screen_title, chain, pool_id, pool_name, eventProperties } = args;
	try {
		mixpanel.track(args.eventMessage, {
			user_id,
			screen_title,
			chain,
			pool_id,
			pool_name,
			...eventProperties,
			environment: ENVIRONMENT,
			dev: import.meta.env.DEV,
		});
	} catch (error) {
		console.error("[trackMetrics] Error capturing event:", error);
	}
};

const flushQueue = () => {
	const now = Date.now();
	while (eventQueue.length) {
		const item = eventQueue.shift();
		if (item && now - item.timestamp <= EVENT_TTL) sendEvent(item.args);
	}
};

export const trackMetrics = (args: IUseMetricsTrackerArgs) => {
	if (!ANALYTICS_ENABLED) return;
	if (isAnalyticsReady) sendEvent(args);
	else eventQueue.push({ args, timestamp: Date.now() });
};

export const useMetricsTracker = () => ({ trackMetrics });

const REJECTED = /reject|denied|cancel|declin|user abort/i;

/**
 * One event for every failed transaction: "Transaction rejected" when the user
 * declined in the wallet, "Transaction failed" otherwise. `action` is what was
 * being sent (deposit, withdraw, claim, bridge…).
 */
export const trackTxError = (
	error: unknown,
	action: string,
	ctx: Pick<IUseMetricsTrackerArgs, "chain" | "pool_id" | "pool_name"> & { tranche?: number },
) => {
	const message = error instanceof Error ? error.message : String(error);
	const { tranche, ...rest } = ctx;
	trackMetrics({
		eventMessage: REJECTED.test(message) ? "Transaction rejected" : "Transaction failed",
		...rest,
		eventProperties: { action, tranche, error: message.slice(0, 200) },
	});
};
