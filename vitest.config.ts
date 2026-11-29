import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));

const shared = {
    resolve: {
        alias: {
            "@": path.resolve(root, "./src"),
            "@canvas": path.resolve(root, "./src/features/canvas"),
        },
    },
    define: {
        __APP_VERSION__: JSON.stringify("test"),
        __APP_RELEASES__: JSON.stringify([]),
    },
};

export default defineConfig({
    ...shared,
    test: {
        globals: false,
        environment: "jsdom",
        testTimeout: 15_000,
        setupFiles: ["./src/test/vitest.setup.ts"],
        css: false,
        coverage: {
            provider: "v8",
            include: ["src/features/canvas/**/*.{ts,tsx}"],
            exclude: [
                "src/**/*.{test,spec}.{ts,tsx}",
                "src/test/**",
                "src/**/*.d.ts",
                "src/features/canvas/**/__tests__/**",
                "src/features/canvas/main.tsx",
                "src/features/canvas/integration/**",
            ],
            thresholds: {
                // Honest floor for the current canvas surface area; raise as suites expand.
                lines: 2,
                functions: 2,
                statements: 2,
            },
        },
        projects: [
            {
                ...shared,
                test: {
                    name: "unit",
                    environment: "jsdom",
                    setupFiles: ["./src/test/vitest.setup.ts"],
                    include: ["src/**/*.{test,spec}.{ts,tsx}"],
                },
            },
            {
                ...shared,
                test: {
                    name: "integration",
                    environment: "jsdom",
                    setupFiles: ["./src/test/vitest.setup.ts"],
                    include: ["tests/integration/**/*.{test,spec}.{ts,tsx}"],
                },
            },
            {
                ...shared,
                test: {
                    name: "regression",
                    environment: "jsdom",
                    setupFiles: ["./src/test/vitest.setup.ts"],
                    include: ["tests/**/*.{test,spec}.{ts,tsx}", "!tests/integration/**"],
                },
            },
        ],
    },
});
