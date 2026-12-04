export type TextEditRange = {
    startLine: number;
    endLine: number;
};

export type TextSelection = TextEditRange & {
    text: string;
};

export type AuthorEditScope = {
    wholeDocument: boolean;
    selections: TextSelection[];
    reason?: string;
};

function splitLines(content: string): string[] {
    return content.split(/\n/);
}

function joinLines(lines: string[]): string {
    return lines.join("\n");
}

export function validateNonOverlappingRanges(ranges: TextEditRange[]): void {
    const sorted = [...ranges].sort((a, b) => a.startLine - b.startLine);
    for (let i = 0; i < sorted.length; i += 1) {
        const range = sorted[i]!;
        if (range.startLine < 1 || range.endLine < range.startLine) {
            throw new Error(`Invalid range ${range.startLine}-${range.endLine}`);
        }
        if (i > 0) {
            const prev = sorted[i - 1]!;
            if (range.startLine <= prev.endLine) {
                throw new Error(`Overlapping ranges ${prev.startLine}-${prev.endLine} and ${range.startLine}-${range.endLine}`);
            }
        }
    }
}

/** Bind selections to exact line text; throws if mismatch (protects surrounding bytes). */
export function bindSelections(content: string, selections: TextSelection[]): TextSelection[] {
    const lines = splitLines(content);
    validateNonOverlappingRanges(selections);
    return selections.map((selection) => {
        const slice = lines.slice(selection.startLine - 1, selection.endLine).join("\n");
        if (slice !== selection.text) {
            throw new Error(
                `Selection text mismatch at lines ${selection.startLine}-${selection.endLine}`,
            );
        }
        return selection;
    });
}

export function applySelectionReplacements(
    content: string,
    selections: TextSelection[],
    replacements: Record<string, string>,
): string {
    const bound = bindSelections(content, selections);
    const lines = splitLines(content);
    // Apply from bottom so earlier line numbers stay stable.
    const ordered = [...bound].sort((a, b) => b.startLine - a.startLine);
    ordered.forEach((selection, reverseIndex) => {
        const index = bound.length - 1 - reverseIndex;
        const key = `selection_${index}`;
        const alt = `selection_${index}_text`;
        const next = replacements[key] ?? replacements[alt];
        if (typeof next !== "string") {
            throw new Error(`Missing replacement for ${key}`);
        }
        const nextLines = splitLines(next.replace(/\n$/, ""));
        lines.splice(selection.startLine - 1, selection.endLine - selection.startLine + 1, ...nextLines);
    });
    return joinLines(lines);
}

export function normalizeAuthorEditScope(raw: unknown, content: string): AuthorEditScope {
    const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const wholeDocument = Boolean(obj.wholeDocument);
    const selectionsRaw = Array.isArray(obj.selections) ? obj.selections : [];
    const selections: TextSelection[] = selectionsRaw.map((item, index) => {
        const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        const startLine = Number(row.startLine);
        const endLine = Number(row.endLine);
        let text = typeof row.text === "string" ? row.text : "";
        if (!text && Number.isFinite(startLine) && Number.isFinite(endLine)) {
            text = splitLines(content).slice(startLine - 1, endLine).join("\n");
        }
        if (!Number.isFinite(startLine) || !Number.isFinite(endLine)) {
            throw new Error(`Invalid selection at index ${index}`);
        }
        return { startLine, endLine, text };
    });
    if (!wholeDocument && !selections.length) {
        throw new Error("Scope must be wholeDocument or include selections");
    }
    if (!wholeDocument) bindSelections(content, selections);
    return {
        wholeDocument,
        selections,
        reason: typeof obj.reason === "string" ? obj.reason : undefined,
    };
}
