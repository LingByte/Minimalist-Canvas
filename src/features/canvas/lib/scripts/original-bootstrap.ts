import type { OriginalWizardDraft, ScriptWorkspace } from "./types";
import { workspaceFromOriginalDraft } from "./types";

const BOOTSTRAP_KEY = "minimalist-canvas:script-original-bootstrap";

export type OriginalBootstrap = {
    workspace: ScriptWorkspace;
    draft: OriginalWizardDraft;
};

/** In-memory copy so React Strict Mode remounts don't lose the handoff after a take(). */
let memoryBootstrap: OriginalBootstrap | null = null;

export function saveOriginalBootstrap(draft: OriginalWizardDraft) {
    const payload: OriginalBootstrap = {
        draft,
        workspace: workspaceFromOriginalDraft(draft),
    };
    memoryBootstrap = payload;
    try {
        sessionStorage.setItem(BOOTSTRAP_KEY, JSON.stringify(payload));
    } catch {
        // storage unavailable — memory still holds it for this session
    }
    return payload;
}

export function peekOriginalBootstrap(): OriginalBootstrap | null {
    if (memoryBootstrap?.workspace && memoryBootstrap?.draft) return memoryBootstrap;
    try {
        const raw = sessionStorage.getItem(BOOTSTRAP_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as OriginalBootstrap;
        if (!parsed?.workspace || !parsed?.draft) return null;
        memoryBootstrap = parsed;
        return parsed;
    } catch {
        return null;
    }
}

/** Read without clearing — safe under Strict Mode double-mount. */
export function takeOriginalBootstrap(): OriginalBootstrap | null {
    return peekOriginalBootstrap();
}

export function clearOriginalBootstrap() {
    memoryBootstrap = null;
    try {
        sessionStorage.removeItem(BOOTSTRAP_KEY);
    } catch {
        // storage unavailable
    }
}
