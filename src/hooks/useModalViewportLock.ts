import { useEffect } from "react";

// Every modal in the app (our own sign-in, bridge, wallet pickers and any
// dialog Crossmint still opens) renders into a portal on document.body with
// role="dialog" aria-modal="true". Their scroll lock is just
// `body.style.overflow = "hidden"`, which iOS WebViews (Telegram mini app)
// ignore: the page behind the blur still scrolls, and focusing an input makes
// iOS pan the whole document to reveal it. This hook pins the page while a
// portaled dialog is open and keeps bottom sheets above the keyboard.
const DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"]';

function findPortaledDialog(): HTMLElement | null {
	const dialogs = document.querySelectorAll<HTMLElement>(DIALOG_SELECTOR);
	for (const el of dialogs) {
		// Only portaled modals, never in-app dialogs rendered inside #root.
		if (el.closest("#root")) continue;
		return el;
	}
	return null;
}

export function useModalViewportLock(): void {
	useEffect(() => {
		const html = document.documentElement;
		let dialog: HTMLElement | null = null;
		let savedY = 0;
		let raf = 0;

		const viewportBottom = () => {
			const vv = window.visualViewport;
			return vv ? vv.height + vv.offsetTop : window.innerHeight;
		};

		const updateKeyboard = () => {
			if (!dialog) return;
			// Distance from the layout viewport's bottom to the top of the keyboard.
			const kb = Math.max(0, window.innerHeight - viewportBottom());
			html.style.setProperty("--kb-inset", `${Math.round(kb)}px`);
			// iOS may still scroll the document to reveal the focused input; undo it.
			if (window.scrollY !== 0) window.scrollTo(0, 0);
		};

		const onScroll = () => {
			if (dialog && window.scrollY !== 0) window.scrollTo(0, 0);
		};

		const lock = (el: HTMLElement) => {
			dialog = el;
			el.dataset.resuModal = "sheet";
			savedY = window.scrollY;
			html.classList.add("modal-open");
			document.body.style.top = `-${savedY}px`;
			updateKeyboard();
			window.addEventListener("scroll", onScroll, { passive: true });
			window.visualViewport?.addEventListener("resize", updateKeyboard);
			window.visualViewport?.addEventListener("scroll", updateKeyboard);
		};

		const unlock = () => {
			if (!dialog) return;
			delete dialog.dataset.resuModal;
			dialog = null;
			html.classList.remove("modal-open");
			document.body.style.top = "";
			html.style.removeProperty("--kb-inset");
			window.removeEventListener("scroll", onScroll);
			window.visualViewport?.removeEventListener("resize", updateKeyboard);
			window.visualViewport?.removeEventListener("scroll", updateKeyboard);
			window.scrollTo(0, savedY);
		};

		const sync = () => {
			const next = findPortaledDialog();
			if (next === dialog) return;
			if (dialog) unlock();
			if (next) lock(next);
		};

		sync();
		const mo = new MutationObserver(() => {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(sync);
		});
		mo.observe(document.body, { childList: true, subtree: true });

		return () => {
			mo.disconnect();
			cancelAnimationFrame(raf);
			unlock();
		};
	}, []);
}
