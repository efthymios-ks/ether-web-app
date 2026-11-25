import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        projects: [
            {
                test: {
                    name: 'logic',
                    include: [
                        'src/core/**/*.test.ts',
                        'src/network/**/*.test.ts',
                        'src/discovery/**/*.test.ts',
                        'src/client/**/*.test.ts',
                        'src/storage/**/*.test.ts',
                        'src/media/**/*.test.ts',
                        'src/qr/**/*.test.ts',
                        'src/platform/**/*.test.ts',
                        'src/sw/**/*.test.ts',
                        'scripts/**/*.test.mjs',
                        'relay/**/*.test.ts',
                    ],
                    environment: 'node',
                    // Real-time waits and whole-tree scans run slower with every test file going at once.
                    testTimeout: 15_000,
                },
            },
            {
                test: {
                    name: 'ui',
                    include: ['src/app/**/*.test.ts'],
                    environment: 'happy-dom',
                    setupFiles: ['src/app/testing/happyDomSetup.ts'],
                    testTimeout: 15_000,
                },
            },
        ],
    },
});
