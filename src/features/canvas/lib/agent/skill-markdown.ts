/** Parse Claude-style SKILL.md frontmatter, including YAML `|` / `>` blocks. */
export function parseSkillFrontmatter(text: string): Record<string, string> {
    const meta: Record<string, string> = {};
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
        const match = lines[index].match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
        if (!match) continue;
        const key = match[1];
        const raw = match[2].trim();
        if (raw === "|" || raw === "|-" || raw === "|+" || raw === ">" || raw === ">-" || raw === ">+") {
            const folded = raw.startsWith(">");
            const block: string[] = [];
            let indent = -1;
            let cursor = index + 1;
            while (cursor < lines.length) {
                const next = lines[cursor];
                if (!next.trim()) {
                    block.push("");
                    cursor += 1;
                    continue;
                }
                const indentMatch = next.match(/^(\s+)(.*)$/);
                if (!indentMatch) break;
                if (indent < 0) indent = indentMatch[1].length;
                if (indentMatch[1].length < indent) break;
                block.push(next.slice(indent));
                cursor += 1;
            }
            while (block.length && !block[block.length - 1]) block.pop();
            meta[key] = folded ? block.join(" ").replace(/\s+/g, " ").trim() : block.join("\n").trim();
            index = cursor - 1;
            continue;
        }
        meta[key] = raw.replace(/^["']|["']$/g, "").trim();
    }
    return meta;
}

export function parseSkillMarkdown(
    content: string,
    dirName: string,
    normalizeName: (value: string) => string,
): { name: string; description: string; instructions: string } | null {
    const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    const meta = match ? parseSkillFrontmatter(match[1]) : {};
    const instructions = (match ? match[2] : content).trim();
    const name = normalizeName(meta.name || dirName);
    if (!name || !instructions) return null;
    return { name, description: (meta.description || "").trim(), instructions };
}
