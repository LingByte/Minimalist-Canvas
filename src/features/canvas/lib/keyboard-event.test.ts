import { describe, expect, it } from "vitest";

import { getUndoRedoShortcut, isEditableShortcutTarget, isImeComposing, isPlainEnterKey } from "./keyboard-event";

describe("keyboard-event", () => {
    it("detects IME composition via flags and keyCode 229", () => {
        expect(isImeComposing({ isComposing: true })).toBe(true);
        expect(isImeComposing({ keyCode: 229 })).toBe(true);
        expect(isImeComposing({ nativeEvent: { which: 229 } })).toBe(true);
        expect(isImeComposing({ key: "Enter" })).toBe(false);
    });

    it("only treats unmodified Enter as plain submit", () => {
        expect(isPlainEnterKey({ key: "Enter" })).toBe(true);
        expect(isPlainEnterKey({ key: "Enter", shiftKey: true })).toBe(false);
        expect(isPlainEnterKey({ key: "Enter", metaKey: true })).toBe(false);
        expect(isPlainEnterKey({ key: "Enter", isComposing: true })).toBe(false);
        expect(isPlainEnterKey({ key: "a" })).toBe(false);
    });

    it("maps undo / redo shortcuts", () => {
        expect(getUndoRedoShortcut({ key: "z", metaKey: true })).toBe("undo");
        expect(getUndoRedoShortcut({ key: "z", ctrlKey: true })).toBe("undo");
        expect(getUndoRedoShortcut({ key: "z", metaKey: true, shiftKey: true })).toBe("redo");
        expect(getUndoRedoShortcut({ key: "y", ctrlKey: true })).toBe("redo");
        expect(getUndoRedoShortcut({ key: "z", metaKey: true, altKey: true })).toBe(null);
        expect(getUndoRedoShortcut({ key: "z" })).toBe(null);
    });

    it("treats textboxes and contenteditable as editable shortcut targets", () => {
        const input = document.createElement("input");
        expect(isEditableShortcutTarget(input)).toBe(true);
        const box = document.createElement("div");
        box.setAttribute("role", "textbox");
        expect(isEditableShortcutTarget(box)).toBe(true);
        const editable = document.createElement("div");
        editable.setAttribute("contenteditable", "true");
        expect(isEditableShortcutTarget(editable)).toBe(true);
        const ignored = document.createElement("div");
        ignored.setAttribute("data-canvas-shortcuts-ignore", "");
        const child = document.createElement("span");
        ignored.append(child);
        expect(isEditableShortcutTarget(child)).toBe(true);
        expect(isEditableShortcutTarget(document.createElement("div"))).toBe(false);
    });
});
