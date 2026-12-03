/** Fixed workflow steps that bind one skill package each (FM parity). */
export const SKILL_SLOTS = [
    {
        slot: "original.outline",
        labelKey: "config.skillBindings.slots.originalOutline",
        active: true,
    },
    {
        slot: "flova.image",
        labelKey: "config.skillBindings.slots.flovaImage",
        /** UI binding only until Flova production panel lands. */
        active: false,
    },
    {
        slot: "original.episodes",
        labelKey: "config.skillBindings.slots.originalEpisodes",
        active: true,
    },
    {
        slot: "adapt.convert",
        labelKey: "config.skillBindings.slots.adaptConvert",
        active: false,
    },
    {
        slot: "storyboard",
        labelKey: "config.skillBindings.slots.storyboard",
        active: true,
    },
    {
        slot: "asset.breakdown",
        labelKey: "config.skillBindings.slots.assetBreakdown",
        active: true,
    },
] as const;

export type SkillSlotId = (typeof SKILL_SLOTS)[number]["slot"];

export type SkillSlotBindings = Partial<Record<SkillSlotId, string>>;

export function isSkillSlotId(value: string): value is SkillSlotId {
    return SKILL_SLOTS.some((item) => item.slot === value);
}

export function normalizeSkillSlotBindings(raw: unknown): SkillSlotBindings {
    if (!raw || typeof raw !== "object") return {};
    const out: SkillSlotBindings = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!isSkillSlotId(key)) continue;
        if (typeof value !== "string") continue;
        const name = value.trim();
        if (name) out[key] = name;
    }
    return out;
}
