import { useEffect, useRef, useState } from "react";
import { useOmniston } from "@ston-fi/omniston-sdk-react";
import type { BridgeAsset } from "../lib/bridge.ts";
import { requestOrderQuote, type OrderQuote } from "../lib/bridgeSwap.ts";
import { parseAmount } from "../lib/format.ts";
import { t } from "../i18n/index.ts";

const QUOTE_DEBOUNCE_MS = 350;

export type BridgeQuoteState = {
	quote: OrderQuote | null;
	loading: boolean;
	error: string | null;
};

export function useBridgeQuote({
	amount,
	inputAsset,
	outputAsset,
	enabled,
}: {
	amount: string;
	inputAsset: BridgeAsset;
	outputAsset: BridgeAsset;
	enabled: boolean;
}): BridgeQuoteState {
	const omniston = useOmniston();
	const [state, setState] = useState<BridgeQuoteState>({ quote: null, loading: false, error: null });
	const requestId = useRef(0);

	const decimals = inputAsset.meta.decimals;

	useEffect(() => {
		const id = ++requestId.current;
		const trimmed = amount.trim();
		const units = trimmed ? parseAmount(trimmed, BigInt(decimals)) : null;

		if (!enabled || units === null || units <= 0n) {
			setState({ quote: null, loading: false, error: null });
			return;
		}

		setState((prev) => ({ quote: prev.quote, loading: true, error: null }));

		const timer = window.setTimeout(() => {
			if (id !== requestId.current) return;
			requestOrderQuote({
				amount: trimmed,
				inputAsset,
				omnistonClient: omniston,
				outputAsset,
			}).then(
				(quote) => {
					if (id !== requestId.current) return;
					setState({ quote, loading: false, error: null });
				},
				(error: unknown) => {
					if (id !== requestId.current) return;
					setState({
						quote: null,
						loading: false,
						error: error instanceof Error && error.message ? error.message : t("Couldn't get a quote"),
					});
				},
			);
		}, QUOTE_DEBOUNCE_MS);

		return () => {
			window.clearTimeout(timer);
		};
	}, [amount, decimals, enabled, inputAsset, omniston, outputAsset]);

	// Invalidate in-flight responses as soon as the inputs change.
	useEffect(() => {
		return () => {
			requestId.current++;
		};
	}, []);

	return state;
}
