type NativeKeyboardEventLike = {
    isComposing?: boolean;
    keyCode?: number;
    which?: number;
};

type KeyboardEventLike = NativeKeyboardEventLike & {
    key?: string;
    shiftKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    nativeEvent?: NativeKeyboardEventLike;
};

export function isImeComposing(event: KeyboardEventLike) {
    const nativeEvent = event.nativeEvent;
    return Boolean(event.isComposing || nativeEvent?.isComposing || event.keyCode === 229 || event.which === 229 || nativeEvent?.keyCode === 229 || nativeEvent?.which === 229);
}

export function isPlainEnterKey(event: KeyboardEventLike) {
    return event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !isImeComposing(event);
}

/** True when focus is in a field that should keep native / local undo-redo (not canvas undo). */
export function isEditableShortcutTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
        return true;
    }
    if (target.closest("[data-canvas-shortcuts-ignore],[data-canvas-no-zoom],.cm-editor,.cm-content")) {
        return true;
    }
    if (target.closest("[role='textbox']")) return true;
    const editable = target.closest("[contenteditable]");
    if (!editable) return false;
    const raw = (editable.getAttribute("contenteditable") || "").trim().toLowerCase();
    return raw === "" || raw === "true" || raw === "plaintext-only";
}

/** Cmd/Ctrl+Z (undo), Cmd/Ctrl+Shift+Z or Cmd/Ctrl+Y (redo). */
export function getUndoRedoShortcut(event: KeyboardEventLike): "undo" | "redo" | null {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || isImeComposing(event)) return null;
    const key = (event.key || "").toLowerCase();
    if (key === "z") return event.shiftKey ? "redo" : "undo";
    if (key === "y" && !event.shiftKey) return "redo";
    return null;
}
