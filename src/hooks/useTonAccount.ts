import { useEffect } from "react";
import { useTonAddress } from "@tonconnect/ui-react";
import { rememberAddress } from "../lib/addressMemory.ts";

/** Live TON address; remembers the last connected one and forgets it on an explicit disconnect. */
export function useTonAccount(): string | null {
	const live = useTonAddress() || null;
	useEffect(() => {
		if (live) rememberAddress("ton", live);
	}, [live]);
	return live;
}
