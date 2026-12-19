import { create } from "zustand";

import {
    formatSkillPackageTree,
    installBuiltinSkill,
    installBuiltinSkillFromZip,
    loadBuiltinSkills,
    uninstallBuiltinSkill,
    isShippedBuiltinSkill,
    type BuiltinSkill,
    type BuiltinSkillInput,
    type BuiltinSkillInstallResult,
} from "@canvas/lib/agent/builtin-skills";
import { hydrateSkillResources } from "@canvas/lib/creative-harness/skills/skill-resources";
import { canvasSkillRuntimeNote, skillCardBlurb } from "@canvas/lib/agent/skill-display";
import i18n from "@canvas/i18n";

const STORAGE_KEY = "canvas-builtin-skill";
const HIDDEN_KEY = "canvas-builtin-skill-hidden";

function readHiddenNames(): string[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = localStorage.getItem(HIDDEN_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    } catch {
        return [];
    }
}

function writeHiddenNames(names: string[]) {
    try {
        if (!names.length) localStorage.removeItem(HIDDEN_KEY);
        else localStorage.setItem(HIDDEN_KEY, JSON.stringify([...new Set(names)].sort()));
    } catch {
        // storage unavailable
    }
}

type BuiltinSkillStore = {
    skills: BuiltinSkill[];
    /** Shipped skills the user removed from the library (still in the app bundle). */
    hiddenNames: string[];
    showHidden: boolean;
    selectedName: string;
    loading: boolean;
    loaded: boolean;
    error: string;
    load: (force?: boolean, projectId?: string) => Promise<void>;
    select: (name: string) => void;
    install: (input: BuiltinSkillInput) => Promise<BuiltinSkill>;
    installZip: (bytes: Uint8Array, fallbackName?: string) => Promise<BuiltinSkillInstallResult>;
    uninstall: (name: string) => Promise<void>;
    hide: (name: string) => void;
    unhide: (name: string) => void;
    setShowHidden: (value: boolean) => void;
    /** Skills visible in the library / agent picker (respects hide + showHidden). */
    visibleSkills: () => BuiltinSkill[];
};

export const useBuiltinSkillStore = create<BuiltinSkillStore>((set, get) => ({
    skills: [],
    hiddenNames: readHiddenNames(),
    showHidden: false,
    selectedName: typeof window === "undefined" ? "" : localStorage.getItem(STORAGE_KEY) || "",
    loading: false,
    loaded: false,
    error: "",
    load: async (force = false, projectId?: string) => {
        if (get().loading || (get().loaded && !force && !projectId)) return;
        set({ loading: true });
        const { skills, error } = await loadBuiltinSkills();
        let merged = skills;
        if (projectId) {
            const { loadProjectWorkspaceSkills, mergeProjectSkills } = await import(
                "@canvas/lib/agent/project-workspace-skills"
            );
            merged = mergeProjectSkills(skills, await loadProjectWorkspaceSkills(projectId));
        }
        const selectedName = get().selectedName;
        const hidden = new Set(get().hiddenNames);
        const nextSelected =
            merged.some((skill) => skill.name === selectedName) && !hidden.has(selectedName) ? selectedName : "";
        set({
            skills: merged,
            loading: false,
            loaded: true,
            error: error || "",
            selectedName: nextSelected,
        });
        if (!nextSelected && selectedName) {
            try {
                localStorage.removeItem(STORAGE_KEY);
            } catch {
                // storage unavailable
            }
        }
    },
    select: (name) => {
        set({ selectedName: name });
        try {
            if (name) localStorage.setItem(STORAGE_KEY, name);
            else localStorage.removeItem(STORAGE_KEY);
        } catch {
            // storage unavailable
        }
    },
    install: async (input) => {
        const skill = await installBuiltinSkill(input);
        // Installing (or reinstalling) clears a prior hide for that name.
        const hiddenNames = get().hiddenNames.filter((item) => item !== skill.name);
        writeHiddenNames(hiddenNames);
        set({ hiddenNames });
        await get().load(true);
        get().select(skill.name);
        return skill;
    },
    installZip: async (bytes, fallbackName) => {
        const skill = await installBuiltinSkillFromZip(bytes, fallbackName);
        const hiddenNames = get().hiddenNames.filter((item) => item !== skill.name);
        writeHiddenNames(hiddenNames);
        set({ hiddenNames });
        await get().load(true);
        get().select(skill.name);
        return skill;
    },
    uninstall: async (name) => {
        const skill = get().skills.find((item) => item.name === name);
        if (skill && isShippedBuiltinSkill(skill)) {
            throw new Error("shipped skills cannot be uninstalled");
        }
        await uninstallBuiltinSkill(name);
        if (get().selectedName === name) get().select("");
        await get().load(true);
    },
    hide: (name) => {
        const hiddenNames = [...new Set([...get().hiddenNames, name])];
        writeHiddenNames(hiddenNames);
        if (get().selectedName === name) get().select("");
        set({ hiddenNames });
    },
    unhide: (name) => {
        const hiddenNames = get().hiddenNames.filter((item) => item !== name);
        writeHiddenNames(hiddenNames);
        set({ hiddenNames });
    },
    setShowHidden: (value) => set({ showHidden: value }),
    visibleSkills: () => {
        const { skills, hiddenNames, showHidden } = get();
        if (showHidden) return skills;
        const hidden = new Set(hiddenNames);
        return skills.filter((skill) => !hidden.has(skill.name));
    },
}));

/** Instructions of the selected skill, injected into the agent system prompt. */
export function selectedBuiltinSkillPrompt(): string {
    const { skills, selectedName, hiddenNames } = useBuiltinSkillStore.getState();
    if (hiddenNames.includes(selectedName)) return "";
    const skill = skills.find((item) => item.name === selectedName);
    if (!skill) return "";
    const tree = formatSkillPackageTree(skill.name, skill.packageEntries);
    const resources = hydrateSkillResources(skill)
        .map((resource) => {
            const body = resource.body.trim();
            const clipped = body.length > 8000 ? `${body.slice(0, 8000)}…` : body;
            return `\n\n### ${resource.path}\n${clipped}`;
        })
        .join("");
    return `The user selected the "${skill.name}" skill. Follow these instructions:\n\n${skill.instructions}\n\n${canvasSkillRuntimeNote(skill.name)}\n\nPackage structure (read-only; scripts are never auto-executed):\n${tree}${resources}`;
}

export function builtinSkillToSummary(skill: BuiltinSkill) {
    return {
        name: skill.name,
        description: skill.description,
        shortDescription: skillCardBlurb(
            skill.description,
            i18n.t(`skillsLibrary.summaries.${skill.name}`, { defaultValue: "" }),
        ),
        interface: {
            displayName: i18n.t(`skillsLibrary.titles.${skill.name}`, { defaultValue: skill.name }),
            shortDescription: skillCardBlurb(
                skill.description,
                i18n.t(`skillsLibrary.summaries.${skill.name}`, { defaultValue: "" }),
            ),
            defaultPrompt: "",
        },
        path: skill.path,
        scope: "user" as const,
        enabled: true,
        managed: true,
    };
}
