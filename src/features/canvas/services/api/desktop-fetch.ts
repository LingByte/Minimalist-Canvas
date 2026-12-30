/** Desktop text/stream calls must bypass WKWebView fetch, which drops idle requests around 60s. */
export async function apiFetch(input: string, init?: RequestInit) {
    const { isTauri } = await import("@canvas/services/fs-store");
    if (isTauri()) {
        const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
        return tauriFetch(input, init);
    }
    return fetch(input, init);
}
