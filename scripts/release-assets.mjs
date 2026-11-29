/** Stable desktop download asset names published by `.github/workflows/release.yml`. */

export const STABLE_ASSETS = [
    "Minimalist-Canvas-macOS.dmg",
    "Minimalist-Canvas-Windows-x64.exe",
    "latest.json",
];

export const REPO = "LingByte/Minimalist-Canvas";

export function versionFromTag(tag) {
    return String(tag || "").replace(/^v/, "");
}

export function tagFromVersion(version) {
    const raw = String(version || "").trim();
    if (!raw) return "";
    return raw.startsWith("v") ? raw : `v${raw}`;
}

export function releaseDownloadUrl(asset, tag = "latest") {
    const name = encodeURIComponent(asset);
    if (tag === "latest") {
        return `https://github.com/${REPO}/releases/latest/download/${name}`;
    }
    return `https://github.com/${REPO}/releases/download/${tagFromVersion(tag)}/${name}`;
}

export function readPackageVersion(pkg = {}) {
    return String(pkg.version || "").trim();
}

export function versionsAligned({ packageJson, tauriConf, cargoToml, uiVersion }) {
    const pkg = readPackageVersion(packageJson);
    const tauri = String(tauriConf?.version || "").trim();
    const cargoMatch = String(cargoToml || "").match(/^version\s*=\s*"([^"]+)"/m);
    const cargo = cargoMatch?.[1] || "";
    const ui = String(uiVersion || "").trim().replace(/^v/, "");
    return {
        package: pkg,
        tauri,
        cargo,
        ui,
        ok: Boolean(pkg) && pkg === tauri && pkg === cargo && pkg === ui,
    };
}
