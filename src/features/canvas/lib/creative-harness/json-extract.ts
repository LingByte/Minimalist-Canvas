function findBalancedJsonSpan(text: string): string | null {
    let start = -1;
    let opening = "";
    let closing = "";
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = 0; i < text.length; i += 1) {
        const char = text[i];
        if (start < 0) {
            if (char === "{") {
                start = i;
                opening = "{";
                closing = "}";
                depth = 1;
            } else if (char === "[") {
                start = i;
                opening = "[";
                closing = "]";
                depth = 1;
            }
            continue;
        }

        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (char === "\\") {
                escaped = true;
            } else if (char === "\"") {
                inString = false;
            }
            continue;
        }

        if (char === "\"") {
            inString = true;
            continue;
        }
        if (char === opening) depth += 1;
        if (char === closing) depth -= 1;
        if (depth === 0) return text.slice(start, i + 1);
    }

    return null;
}

export function extractJson(text: string): string {
    const trimmed = text.trim();
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) return fence[1].trim();
    return findBalancedJsonSpan(trimmed) || trimmed;
}

export function parseJsonObject<T extends Record<string, unknown>>(text: string): T | null {
    const candidates = [extractJson(text), text.trim()].filter(Boolean);
    for (const candidate of candidates) {
        try {
            const value = JSON.parse(candidate);
            if (value && typeof value === "object" && !Array.isArray(value)) return value as T;
        } catch {
            // try next candidate
        }
    }
    return null;
}
