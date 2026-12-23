import { EPISODES_BY_LENGTH, type EpisodeLength } from "./catalog-tags";

export const SCRIPT_SOURCES = ["blank", "manual", "original", "fanqie", "file"] as const;

export type ScriptSource = (typeof SCRIPT_SOURCES)[number];

export type ScriptAiMode = "generate" | "continue" | "revise";

export type ScriptWorkspace = {
    writingMode?: "original" | "adapt";
    idea?: string;
    style?: string;
    audience?: string;
    plot?: string;
    theme?: string;
    era?: string;
    identity?: string;
    episodeLength?: EpisodeLength;
    episodes?: number;
    polish?: boolean;
    outline?: string;
    logline?: string;
    mood?: string;
    referenceBookId?: string;
    referenceBookPath?: string;
    referenceBookTitle?: string;
    /** Sampled novel text used as adaptation source, not screenplay body. */
    referenceExcerpt?: string;
    adaptationMode?: "faithful" | "core" | "reframe";
    preferredModel?: string;
    skillNames?: string[];
};

export type ScriptRecord = {
    id: string;
    title: string;
    source: ScriptSource;
    content: string;
    workspace?: ScriptWorkspace;
    /** Optional link to a creative-harness work folder if generated. */
    workRoot?: string;
    createdAt: string;
    updatedAt: string;
};

export type ScriptCreateInput = {
    title?: string;
    source?: ScriptSource;
    content?: string;
    workspace?: ScriptWorkspace;
    workRoot?: string;
};

export type ScriptUpdateInput = {
    title?: string;
    content?: string;
    source?: ScriptSource;
    workspace?: ScriptWorkspace;
    workRoot?: string | null;
};

export type OriginalWizardDraft = {
    plot: string;
    theme: string;
    era: string;
    audience: string;
    identity: string;
    episodeLength: EpisodeLength;
};

export function composeOriginalIdea(draft: OriginalWizardDraft) {
    return [
        `情节：${draft.plot}`,
        `主题：${draft.theme}`,
        `时代背景：${draft.era}`,
        `受众：${draft.audience}`,
        `身份设定：${draft.identity}`,
    ].join("\n");
}

export function workspaceFromOriginalDraft(draft: OriginalWizardDraft): ScriptWorkspace {
    return {
        writingMode: "original",
        idea: composeOriginalIdea(draft),
        style: `${draft.era} · ${draft.theme}`,
        audience: draft.audience,
        plot: draft.plot,
        theme: draft.theme,
        era: draft.era,
        identity: draft.identity,
        episodeLength: draft.episodeLength,
        episodes: EPISODES_BY_LENGTH[draft.episodeLength],
        polish: true,
    };
}
