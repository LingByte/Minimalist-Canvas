const EPISODE_HEADING = /^(?:#{1,3}\s*)?第\s*(\d+)\s*集(?:\s+(.+))?$/;

export type ScriptEpisode = {
    number: number;
    title: string;
    text: string;
};

function episodeNumberFromHeading(match: RegExpMatchArray) {
    const number = Number(match[1]);
    return Number.isFinite(number) && number > 0 ? number : 0;
}

export function splitEpisodes(content: string): ScriptEpisode[] {
    const episodes: ScriptEpisode[] = [];
    let current: ScriptEpisode | null = null;
    for (const line of content.split("\n")) {
        const heading = line.trim().match(EPISODE_HEADING);
        if (heading) {
            const number = episodeNumberFromHeading(heading);
            if (!number) {
                if (current) current.text += `\n${line}`;
                continue;
            }
            current = {
                number,
                title: (heading[2] || "").trim(),
                text: line,
            };
            episodes.push(current);
            continue;
        }
        if (!current) continue;
        current.text += `\n${line}`;
    }
    return episodes;
}

export function joinEpisodes(episodes: ScriptEpisode[]) {
    return episodes
        .map((episode) => episode.text.trim())
        .filter(Boolean)
        .join("\n\n");
}

export function episodeTail(content: string, chars = 800) {
    const episodes = splitEpisodes(content);
    const last = episodes.at(-1)?.text.trim() || content.trim();
    return last.slice(-chars);
}

export function highestEpisodeNumber(content: string) {
    const episodes = splitEpisodes(content);
    return episodes.reduce((max, episode) => Math.max(max, episode.number), 0);
}
