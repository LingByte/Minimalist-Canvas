/** Extract and parse the first JSON value (object or array) from model output. */
export function parseJsonReply<T>(raw: string): T {
    const text = raw.trim();
    if (!text) throw new Error("empty model reply");
    try {
        return JSON.parse(text) as T;
    } catch {
        // fall through
    }
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence?.[1]) {
        try {
            return JSON.parse(fence[1].trim()) as T;
        } catch {
            // fall through
        }
    }
    const startObj = text.indexOf("{");
    const startArr = text.indexOf("[");
    let start = -1;
    if (startObj >= 0 && (startArr < 0 || startObj < startArr)) start = startObj;
    else if (startArr >= 0) start = startArr;
    if (start < 0) throw new Error("no JSON found in model reply");
    const opener = text[start];
    const closer = opener === "[" ? "]" : "}";
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let index = start; index < text.length; index += 1) {
        const char = text[index];
        if (inString) {
            if (escape) escape = false;
            else if (char === "\\") escape = true;
            else if (char === '"') inString = false;
            continue;
        }
        if (char === '"') {
            inString = true;
            continue;
        }
        if (char === opener) depth += 1;
        else if (char === closer) {
            depth -= 1;
            if (depth === 0) {
                return JSON.parse(text.slice(start, index + 1)) as T;
            }
        }
    }
    throw new Error("incomplete JSON in model reply");
}
