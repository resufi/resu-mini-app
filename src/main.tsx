import './polyfills';
import { useLang } from './i18n/index.ts';

import React from 'react';
import ReactDOM from 'react-dom/client';
import { THEME, TonConnectUIProvider } from '@tonconnect/ui-react';
import {
  CrossmintAuthProvider,
  CrossmintProvider,
  CrossmintWalletProvider,
} from '@crossmint/client-sdk-react-ui';
import App from './App';
import './styles/tokens.css';
import { env } from "./lib/env.ts";
import { useTheme } from "./hooks/useTheme.ts";
import { installLinkInterceptor, useRoute } from "./lib/route.ts";
import { DocsPage } from "./components/Docs/DocsPage.tsx";
import { AccountPage } from "./components/Account/AccountPage.tsx";
import { initAnalytics } from "./lib/analytics/initAnalytics.ts";
import { useTelegram } from "./hooks/useTelegram.ts";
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

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <CrossmintProvider apiKey={crossmintApiKey}>
            <CrossmintAuthProvider loginMethods={["email"]}>
                <CrossmintWalletProvider>
                    <Root />
                </CrossmintWalletProvider>
            </CrossmintAuthProvider>
        </CrossmintProvider>
    </React.StrictMode>,
);
