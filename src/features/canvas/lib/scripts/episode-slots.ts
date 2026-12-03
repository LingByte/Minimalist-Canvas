import { splitEpisodes } from "./episode-parse";

export type EpisodeStatus = "done" | "writing" | "pending";

export type WritingRange = { from: number; to: number };

/** Parses progress labels like `write:3-5` / `rewrite:2`. */
export function parseWritingRange(progressLabel: string): WritingRange | null {
    const [kind, value = ""] = progressLabel.split(":");
    if (!value) return null;
    if (kind === "write" || kind === "revise") {
        const [fromText, toText] = value.split("-");
        const from = Number(fromText);
        const to = Number(toText || fromText);
        if (!Number.isFinite(from) || !Number.isFinite(to) || from < 1) return null;
        return { from, to };
    }
    if (kind === "rewrite" || kind === "trim") {
        const number = Number(value);
        if (!Number.isFinite(number) || number < 1) return null;
        return { from: number, to: number };
    }
    return null;
}

export function episodeStatus(number: number, range: WritingRange | null, writtenNumbers: Set<number>): EpisodeStatus {
    if (range && number >= range.from && number <= range.to) return "writing";
    if (writtenNumbers.has(number)) return "done";
    return "pending";
}

export type EpisodeSlot = {
    number: number;
    title: string;
    text: string;
    lines: number;
    status: EpisodeStatus;
};

export function buildEpisodeSlots(input: {
    content: string;
    plannedTotal?: number;
    progressLabel?: string;
}): EpisodeSlot[] {
    let episodes = splitEpisodes(input.content);
    // Legacy / unsplit blobs still need a selectable first episode.
    if (!episodes.length && input.content.trim()) {
        episodes = [{ number: 1, title: "", text: input.content.trim() }];
    }
    const byNumber = new Map(episodes.map((episode) => [episode.number, episode]));
    const written = new Set(byNumber.keys());
    const range = parseWritingRange(input.progressLabel || "");
    const planned = Math.max(input.plannedTotal ?? 0, ...written, range?.to ?? 0, 0);
    const total = Math.max(planned, 1);
    const slots: EpisodeSlot[] = [];
    for (let number = 1; number <= total; number += 1) {
        const episode = byNumber.get(number);
        const text = episode?.text || "";
        slots.push({
            number,
            title: episode?.title || "",
            text,
            lines: text ? text.split("\n").filter((line) => line.trim()).length : 0,
            status: episodeStatus(number, range, written),
        });
    }
    return slots;
}

export function replaceEpisodeText(content: string, number: number, text: string) {
    const episodes = splitEpisodes(content);
    const trimmed = text.trim();
    const withHeading = trimmed
        ? /^第\s*\d+\s*集/m.test(trimmed)
            ? trimmed
            : `第${number}集\n${trimmed}`
        : `第${number}集`;
    const index = episodes.findIndex((episode) => episode.number === number);
    if (index === -1) {
        return [...episodes.map((episode) => episode.text.trim()), withHeading].filter(Boolean).join("\n\n");
    }
    return episodes
        .map((episode, i) => (i === index ? withHeading : episode.text.trim()))
        .filter(Boolean)
        .join("\n\n");
}
