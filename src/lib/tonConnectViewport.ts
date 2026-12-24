import { tg } from "./telegram.ts";

/**
 * TonConnect picks its mobile vs desktop modal with a breakpoint of 440px:
 * anything narrower gets the mobile flow, which for Tonkeeper means an
 * immediate redirect to the Tonkeeper web page instead of a QR code.
 *
 * Telegram Desktop opens mini apps in a narrow window (often under 440px), so
 * the QR code is never offered there. TonConnect re-reads `window.innerWidth`
 * on `window` "resize", so temporarily reporting a desktop width while the
 * connect modal is open switches it to the desktop modal (QR + wallet list).
 *
 * Only non-mobile Telegram platforms are affected: on iOS/Android the mobile
 * flow (deep link into the app) is correct, and "weba" is hard-coded to mobile
 * inside TonConnect regardless of viewport.
 */
const DESKTOP_WIDTH = 1024;
const MOBILE_BREAKPOINT = 440;
const MOBILE_PLATFORMS = new Set(["ios", "android", "ipad"]);

export function forceDesktopTonConnectModal(): (() => void) | null {
	if (typeof window === "undefined") return null;

	const app = tg();
	const platform = app?.platform && app.platform !== "unknown" ? app.platform : null;
	if (!platform) return null;
	if (MOBILE_PLATFORMS.has(platform) || platform === "weba") return null;
	if (window.innerWidth > MOBILE_BREAKPOINT) return null;

	const saved = Object.getOwnPropertyDescriptor(window, "innerWidth");
	try {
		Object.defineProperty(window, "innerWidth", {
			configurable: true,
			enumerable: saved?.enumerable ?? true,
			get: () => DESKTOP_WIDTH,
		});
	} catch {
		return null;
	}
	window.dispatchEvent(new Event("resize"));

	let restored = false;
	return () => {
		if (restored) return;
		restored = true;
		try {
			if (saved) {
				Object.defineProperty(window, "innerWidth", saved);
			} else {
				Reflect.deleteProperty(window, "innerWidth");
			}
		} catch {
			// Leave the override in place rather than break the modal close path.
		}
		window.dispatchEvent(new Event("resize"));
	};
}
