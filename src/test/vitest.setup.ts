import "@testing-library/jest-dom/vitest";
import { beforeEach, vi } from "vitest";

const localStorageStore = new Map<string, string>();
const localStorageMock: Storage = {
    get length() {
        return localStorageStore.size;
    },
    clear() {
        localStorageStore.clear();
    },
    getItem(key: string) {
        return localStorageStore.get(key) ?? null;
    },
    key(index: number) {
        return Array.from(localStorageStore.keys())[index] ?? null;
    },
    removeItem(key: string) {
        localStorageStore.delete(key);
    },
    setItem(key: string, value: string) {
        localStorageStore.set(key, String(value));
    },
};

Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: localStorageMock,
});

Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: localStorageMock,
});

vi.mock("@tauri-apps/api/core", () => ({
    invoke: vi.fn(),
    Channel: class MockChannel<T> {
        onmessage: ((message: T) => void) | null = null;
    },
}));

vi.mock("@tauri-apps/api/event", () => ({
    listen: vi.fn(() => Promise.resolve(() => {})),
    emit: vi.fn(),
    once: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock("@tauri-apps/plugin-shell", () => ({
    Command: { create: vi.fn() },
    open: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
    open: vi.fn(),
    save: vi.fn(),
    message: vi.fn(),
    ask: vi.fn(),
    confirm: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
    readTextFile: vi.fn(),
    writeTextFile: vi.fn(),
    readDir: vi.fn(),
    exists: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
    openPath: vi.fn(),
    openUrl: vi.fn(),
    revealItemInDir: vi.fn(),
}));

/** Sync memory persist backend so zustand `persist` stores work in unit/integration tests. */
const memoryPersist = new Map<string, string>();
vi.mock("@canvas/lib/localforage-storage", () => ({
    localForageStorage: {
        getItem: async (name: string) => memoryPersist.get(name) ?? null,
        setItem: async (name: string, value: string) => {
            memoryPersist.set(name, value);
        },
        removeItem: async (name: string) => {
            memoryPersist.delete(name);
        },
    },
    localForageStorageForScope: () => ({
        getItem: async (name: string) => memoryPersist.get(name) ?? null,
        setItem: async (name: string, value: string) => {
            memoryPersist.set(name, value);
        },
        removeItem: async (name: string) => {
            memoryPersist.delete(name);
        },
    }),
}));

beforeEach(() => {
    localStorageMock.clear();
    memoryPersist.clear();
});

Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
    })),
});

globalThis.ResizeObserver = vi.fn().mockImplementation(() => ({
    observe: vi.fn(),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
}));

globalThis.IntersectionObserver = vi.fn().mockImplementation(() => ({
    observe: vi.fn(),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
}));
