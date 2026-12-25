import './polyfills';
import { useLang } from './i18n/index.ts';

import React from 'react';
import ReactDOM from 'react-dom/client';
import { THEME, TonConnectUIProvider } from '@tonconnect/ui-react';
import { CrossmintProvider } from '@crossmint/client-sdk-react-ui';
import { CrossmintWalletBaseProvider } from '@crossmint/client-sdk-react-base';
import App from './App';
import { createDeviceSignerStorage } from './lib/deviceSignerStorage.ts';
import './styles/tokens.css';
import { env } from "./lib/env.ts";
import { useTheme } from "./hooks/useTheme.ts";
import { installLinkInterceptor, useRoute } from "./lib/route.ts";
import { DocsPage } from "./components/Docs/DocsPage.tsx";
import { AccountPage } from "./components/Account/AccountPage.tsx";
import { initAnalytics } from "./lib/analytics/initAnalytics.ts";
import { useTelegram } from "./hooks/useTelegram.ts";
import { useModalViewportLock } from "./hooks/useModalViewportLock.ts";
import { useHorizontalWheel } from "./hooks/useHorizontalWheel.ts";
import { TelegramAuthProvider } from "./providers/TelegramAuthProvider.tsx";
import { initChartPalette } from "./lib/chartPalette.ts";
import { TWA_RETURN_URL } from "./lib/site.ts";
import { installTelegramMock } from "./lib/telegramMock.ts";
import { WalletAuthProvider } from "./providers/WalletAuthProvider.tsx";
import { BottomNav } from "./components/BottomNav/BottomNav.tsx";

installTelegramMock();

initAnalytics();
initChartPalette();
installLinkInterceptor();

const manifestUrl =
	env("VITE_TONCONNECT_MANIFEST_URL") ??
	new URL(

		`${import.meta.env.BASE_URL}tonconnect-manifest.json`.replace(/\/{2,}/g, "/"),
		window.location.origin,
	).toString();

function Root() {
    const theme = useTheme();
    const route = useRoute();
    const lang = useLang();
    useTelegram();
    useModalViewportLock();
    useHorizontalWheel();

    return (
        <TonConnectUIProvider
            manifestUrl={manifestUrl}
            language={lang === "ru" ? "ru" : "en"}
            uiPreferences={{ theme: theme === "dark" ? THEME.DARK : THEME.LIGHT }}
            actionsConfiguration={
                TWA_RETURN_URL
                    ? { twaReturnUrl: TWA_RETURN_URL as `${string}://${string}` }
                    : undefined
            }
        >
            <WalletAuthProvider>
                {route.kind === "app" ? (
                    <App />
                ) : route.kind === "account" ? (
                    <AccountPage />
                ) : (
                    <DocsPage route={route} />
                )}
                {(route.kind === "app" || route.kind === "account") && (
                    <BottomNav active={route.kind} />
                )}
            </WalletAuthProvider>
        </TonConnectUIProvider>
    );
}

const crossmintApiKey = env("VITE_CROSSMINT_API_KEY") ?? "";
const authApiUrl = env("VITE_AUTH_API_URL") ?? "";
// The stock react-ui provider builds an iframe-based device signer storage that
// is unsupported in Telegram's iOS/Android webviews. We mount the base provider
// directly with our IndexedDB + WebCrypto storage instead.
const deviceSignerKeyStorage = createDeviceSignerStorage(crossmintApiKey);

// Without an API key CrossmintProvider throws during render; with no boundary
// that unmounts the whole tree and leaves a blank page. Surface it instead.
class ErrorBoundary extends React.Component<
    { children: React.ReactNode },
    { error: Error | null }
> {
    state = { error: null as Error | null };

    static getDerivedStateFromError(error: Error) {
        return { error };
    }

    render() {
        if (this.state.error) {
            return (
                <div style={{ padding: 24, fontFamily: "system-ui, sans-serif", color: "#111", background: "#fff", minHeight: "100dvh", boxSizing: "border-box" }}>
                    <h2>Something went wrong / Что-то пошло не так</h2>
                    <p style={{ wordBreak: "break-word" }}>{this.state.error.message}</p>
                </div>
            );
        }
        return this.props.children;
    }
}

const root = ReactDOM.createRoot(document.getElementById('root')!);

if (!crossmintApiKey || !authApiUrl) {
    const missing = [
        !crossmintApiKey ? "VITE_CROSSMINT_API_KEY" : null,
        !authApiUrl ? "VITE_AUTH_API_URL" : null,
    ].filter(Boolean);
    root.render(
        <div style={{ padding: 24, fontFamily: "system-ui, sans-serif", color: "#111", background: "#fff", minHeight: "100dvh", boxSizing: "border-box" }}>
            <h2>Wallet service is not configured / Кошелёк не настроен</h2>
            <p>
                {missing.join(", ")} is missing in the build environment. /
                Переменная {missing.join(", ")} не задана в окружении сборки.
            </p>
        </div>,
    );
} else {
    root.render(
        <React.StrictMode>
            <ErrorBoundary>
                <CrossmintProvider apiKey={crossmintApiKey}>
                    <TelegramAuthProvider>
                        <CrossmintWalletBaseProvider deviceSignerKeyStorage={deviceSignerKeyStorage}>
                            <Root />
                        </CrossmintWalletBaseProvider>
                    </TelegramAuthProvider>
                </CrossmintProvider>
            </ErrorBoundary>
        </React.StrictMode>,
    );
}
