import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
    plugins: [react()],

    resolve: {
        alias: {
            '@crossmint/client-sdk-react-ui': fileURLToPath(
                new URL('./smoke.crossmint-stub.tsx', import.meta.url),
            ),
            '@crossmint/client-sdk-react-base': fileURLToPath(
                new URL('./smoke.crossmint-stub.tsx', import.meta.url),
            ),
            '@crossmint/wallets-sdk': fileURLToPath(
                new URL('./smoke.wallets-sdk-stub.ts', import.meta.url),
            ),
        },
    },

    define: {
        'process.env.NODE_ENV': '"production"',

        __RESU_ENV__: JSON.stringify(loadEnv(mode, process.cwd(), 'VITE_')),
    },
    build: {
        outDir: 'dist-smoke',
        emptyOutDir: true,
        lib: { entry: 'src/main.tsx', formats: ['iife'], name: 'ResuApp', fileName: () => 'smoke.js' },
    },
}));
