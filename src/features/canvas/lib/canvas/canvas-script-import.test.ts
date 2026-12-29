import { describe, expect, it, vi } from "vitest";

import { requestImageQuestion } from "@canvas/services/api/image";
import type { AiConfig } from "@canvas/stores/use-config-store";
import { CanvasNodeType } from "@canvas/types/canvas";

import { buildScriptNodes, parseEpisodeNumber, splitScriptForCanvas, splitScriptWithAi } from "./canvas-script-import";

vi.mock("@canvas/services/api/image", () => ({ requestImageQuestion: vi.fn() }));
vi.mock("@canvas/lib/canvas/canvas-generation-helpers", () => ({ buildGenerationConfig: (config: unknown) => config }));

const numbers = (text: string) => splitScriptForCanvas(text).episodes.map((episode) => episode.number);

describe("splitScriptForCanvas", () => {
    it("recognizes common heading styles", () => {
        expect(parseEpisodeNumber("一百零二")).toBe(102);
        expect(parseEpisodeNumber("二十")).toBe(20);
        const text = ["第一集", "a", "【第二集】重逢", "b", "## 第3集：归来", "c", "**Episode 4**", "d", "EPISODE 5 - The Fall", "e", "EP06", "f", "<<<EP:7>>>", "g", "Ep. 8", "h"].join("\n");
        const { episodes } = splitScriptForCanvas(text);
        expect(episodes.map((episode) => episode.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
        expect(episodes[1].title).toBe("重逢");
        expect(episodes[2].title).toBe("归来");
        expect(episodes[4].title).toBe("The Fall");
    });

    it("keeps the body intact and ignores end marks, scenes and prose", () => {
        const body = "1-1 TRAIL [EXT.] [DAY]\n△ She says to Jack: wait.\nEpisode 9 was better than this.\n第9集完\n— END OF EPISODE 1 —";
        const result = splitScriptForCanvas(`《Show》\nEpisode 1\n${body}\nEpisode 2\nnext`);
        expect(result.preface).toBe("《Show》");
        expect(result.episodes).toHaveLength(2);
        expect(result.episodes[0].body).toBe(body);
    });

    it("skips tables of contents, outlines and repeated page headers", () => {
        expect(numbers("第1集\n第2集\n第1集\na\n第1集\nb\n第2集\nc")).toEqual([1, 2]);
        const long = "正文".repeat(50);
        const result = splitScriptForCanvas(`第1集 大纲\n梗概\n第2集 大纲\n梗概\n第1集\n${long}\n第2集\n${long}`);
        expect(result.episodes).toHaveLength(2);
        expect(result.preface).toContain("梗概");
    });
});

describe("splitScriptWithAi", () => {
    it("inserts headings without losing body lines", async () => {
        vi.mocked(requestImageQuestion).mockResolvedValueOnce('```json\n{"starts":[{"line":4,"title":"Two","isHeading":false},{"line":2,"isHeading":true},{"line":99}]}\n```');
        const result = await splitScriptWithAi({ content: "intro\nPART ONE\nalpha\n2-1 ROOM\nbeta", config: {} as AiConfig, model: "m", headingFor: (n) => `Episode ${n}` });
        const { preface, episodes } = splitScriptForCanvas(result);
        expect(preface).toBe("intro");
        expect(episodes.map((episode) => [episode.title, episode.body])).toEqual([["PART ONE", "alpha"], ["Two", "2-1 ROOM\nbeta"]]);
    });
});

describe("buildScriptNodes", () => {
    it("creates one text node per episode beside existing nodes", () => {
        const [existing] = buildScriptNodes([{ title: "old", content: "x" }], [], { x: 0, y: 0 });
        const nodes = buildScriptNodes(Array.from({ length: 30 }, (_, i) => ({ title: `第${i + 1}集`, content: `c${i}` })), [existing], { x: 0, y: 0 });
        expect(new Set(nodes.map((node) => node.id)).size).toBe(30);
        expect(new Set(nodes.map((node) => `${node.position.x},${node.position.y}`)).size).toBe(30);
        expect(nodes.every((node) => node.type === CanvasNodeType.Text && node.position.x > existing.position.x + existing.width)).toBe(true);
        expect(nodes[29]).toMatchObject({ title: "第30集", metadata: { content: "c29" } });
    });
});
