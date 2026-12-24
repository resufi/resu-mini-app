import { useEffect, useRef } from "react";
import type { PanelStatus } from "./types.ts";

/** Reports the panel's button state to the parent on every render. */
export function usePanelStatus(status: PanelStatus, onStatus: (s: PanelStatus) => void) {
	const cb = useRef(onStatus);
	cb.current = onStatus;
	useEffect(() => {
		cb.current(status);
	});
}
