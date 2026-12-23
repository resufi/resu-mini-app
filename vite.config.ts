import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const base = process.env.BASE_PATH ?? '/';

export default defineConfig(({ mode }) => ({
    base,

    define: {
        __RESU_ENV__: JSON.stringify(
            Object.fromEntries(
                Object.entries(loadEnv(mode, process.cwd(), 'VITE_')).filter(([k]) =>
                    k.startsWith('VITE_'),
                ),
            ),
        ),
        // Dev-only: the Crossmint pilot key has no VITE_ prefix so Vite never
        // exposes it to client env or bakes it into a production build.
        __CROSSMINT_DEV_KEY__: JSON.stringify(
            mode === 'development' ? loadEnv(mode, process.cwd(), '').CROSSMINT_API_KEY : undefined,
        ),
    },

    plugins: [react()],

    build: {
        rollupOptions: {
            // crossmint.html is a temporary pilot page; the app itself is index.html.
            input: {
                main: resolve(process.cwd(), 'index.html'),
                crossmint: resolve(process.cwd(), 'crossmint.html'),
            },
        },
    },

    server: {
        port: 5173,
        allowedHosts: ['.trycloudflare.com', '.ngrok-free.app', '.loca.lt', '.serveo.net'],
    },

    preview: {
        port: 5173,
        allowedHosts: ['.trycloudflare.com', '.ngrok-free.app', '.loca.lt', '.serveo.net'],
    },
}));
