import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";

export type SkillResource = {
    path: string;
    body: string;
};

const MAX_RESOURCE_CHARS = 512 * 1024;
const LINK_RE = /(?:`|(?:\[[^\]]*\]\())(references\/[A-Za-z0-9._\- /]+\.(?:md|txt))(?:`|\))/g;

/** Extract `references/...` links from skill markdown body. */
export function listLinkedSkillResourcePaths(instructions: string): string[] {
    const found: string[] = [];
    const seen = new Set<string>();
    for (const match of instructions.matchAll(LINK_RE)) {
        const path = match[1]?.replace(/^\.\//, "").replace(/\\/g, "/");
        if (!path || seen.has(path)) continue;
        seen.add(path);
        found.push(path);
    }
    return found;
}

export function hydrateSkillResources(skill: BuiltinSkill, query?: string): SkillResource[] {
    const files = skill.files || {};
    const linked = listLinkedSkillResourcePaths(skill.instructions || "");
    const out: SkillResource[] = [];
    const seen = new Set<string>();

    for (const path of linked) {
        const body = files[path];
        if (typeof body !== "string" || !body.trim() || seen.has(path)) continue;
        seen.add(path);
        out.push({ path, body: body.slice(0, MAX_RESOURCE_CHARS) });
    }

    if (query?.trim()) {
        const q = query.trim().toLowerCase();
        const scored = Object.entries(files)
            .filter(([path]) => path.startsWith("references/") && !seen.has(path))
            .map(([path, body]) => {
                const text = String(body || "");
                const lower = text.toLowerCase();
                let score = 0;
                if (lower.includes(q)) score += 10;
                for (const token of q.split(/\s+/).filter(Boolean)) {
                    if (lower.includes(token)) score += 2;
                    if (path.toLowerCase().includes(token)) score += 3;
                }
                return { path, body: text, score };
            })
            .filter((item) => item.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 3);
        for (const hit of scored) {
            seen.add(hit.path);
            out.push({ path: hit.path, body: hit.body.slice(0, MAX_RESOURCE_CHARS) });
        }
    }

    return out;
}

export function formatActivatedSkillGuidance(skill: BuiltinSkill, resources: SkillResource[] = []): string {
    const parts = [
        `### ${skill.name}`,
        "",
        "> 方法卡：只提供写作方法，不授予写文件或改盘权限。",
        "",
        (skill.instructions || "").trim(),
    ];
    for (const resource of resources) {
        parts.push("", `#### 参考 · ${resource.path}`, "", resource.body.trim());
    }
    return parts.filter((line, index, arr) => !(line === "" && arr[index - 1] === "")).join("\n");
}

/** Build guidance for a list of skill ids (skip missing unless failClosed). */
export function collectHydratedSkillGuidance(
    skills: BuiltinSkill[],
    ids: readonly string[],
    options: { failClosed?: boolean; query?: string } = {},
): string {
    const byName = new Map(skills.map((skill) => [skill.name, skill]));
    const chunks: string[] = [];
    const missing: string[] = [];
    for (const id of ids) {
        const skill = byName.get(id);
        if (!skill?.instructions?.trim()) {
            missing.push(id);
            continue;
        }
        chunks.push(formatActivatedSkillGuidance(skill, hydrateSkillResources(skill, options.query)));
    }
    if (options.failClosed && missing.length) {
        throw new Error(`Missing skills: ${missing.join(", ")}`);
    }
    return chunks.join("\n\n");
}
