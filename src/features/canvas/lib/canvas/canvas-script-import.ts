import { createCanvasNode } from "@canvas/lib/canvas/canvas-node-factory";
import { parseJsonReply } from "@canvas/lib/production/parse-json";
import { stripScreenplayHtml } from "@canvas/lib/scripts/import-screenplay";
import type { AiConfig } from "@canvas/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData, type Position } from "@canvas/types/canvas";

export const MAX_SCRIPT_IMPORT_CHARS = 1_500_000;
export const SCRIPT_IMPORT_ACCEPT = ".txt,.md,.markdown,.docx,.pdf,.rtf,.odt,.fountain,.fdx,.doc";

export type ImportedEpisode = { number: number; title: string; heading: string; body: string };
export type SplitScript = { preface: string; episodes: ImportedEpisode[] };

const CN_DIGITS: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
const CN_NUMBER = "[0-9０-９零〇一二两三四五六七八九十百千]+";

export function parseEpisodeNumber(raw: string) {
    const text = raw.normalize("NFKC");
    if (/^\d+$/.test(text)) return Number(text);
    let total = 0;
    let digit = 0;
    for (const char of text) {
        if (char in CN_DIGITS) digit = digit * 10 + CN_DIGITS[char];
        else if (char in CN_UNITS) {
            total += (digit || 1) * CN_UNITS[char];
            digit = 0;
        } else return 0;
    }
    return total + digit;
}

const CN_HEADING = new RegExp(`^第\\s*(${CN_NUMBER})\\s*[集话話](.*)$`);
const EN_HEADING = /^(?:episode|ep)\s*[.#．]?\s*(\d{1,4})(?![\d])(.*)$/i;
const MARKER_HEADING = /^<<<\s*EP\s*:\s*(\d+)\s*>>>(.*)$/i;
const END_MARK = /^(?:完|结束|結束|终|終|end|the end|fin)$/i;

function cleanHeading(line: string) {
    return line
        .trim()
        .replace(/^[#>*_\s【[（(《「『=—–-]+/, "")
        .replace(/[*_\s】\]》」』=—–-]+$/, "");
}

function parseHeading(line: string): { number: number; title: string } | null {
    const raw = line.trim();
    if (!raw || raw.length > 80) return null;
    const marker = MARKER_HEADING.exec(raw);
    if (marker) return { number: Number(marker[1]), title: marker[2].trim() };
    const text = cleanHeading(raw);
    const cn = CN_HEADING.exec(text);
    const match = cn || EN_HEADING.exec(text);
    if (!match) return null;
    const number = parseEpisodeNumber(match[1]);
    if (!number) return null;
    const rest = match[2].replace(/^[*_】\]》」』]+/, "");
    const separated = /^[\s:：.．、|｜·\-—–（(【[]/.test(rest);
    const title = rest
        .replace(/^[\s:：.．、|｜·\-—–]+/, "")
        .replace(/\*+/g, "")
        .trim();
    if (END_MARK.test(title.replace(/[（）()【】\[\]。.!！]/g, ""))) return null;
    if (!title) return { number, title };
    // "第1集-第10集" / "Episode 1-5" describe a range.
    if (/^\s*[-—–~～至到&]\s*(第|\d)/.test(rest) && !/\s/.test(title)) return null;
    if (title.length > 50 || /[。]$/.test(title) || /^[，,]/.test(title)) return null;
    if (/[！？!?]$/.test(title) && !/^\s*[:：\-—–|｜]/.test(rest)) return null;
    if (!separated) {
        // "第一集完了" style prose has no separator; accept only short Chinese titles.
        if (!cn || title.length > 16 || /[，,。；;]/.test(title) || /^[中里的时后前和与]/.test(title)) return null;
    }
    if (!cn && /^\s+[a-z]/.test(rest)) return null;
    return { number, title };
}

function prepare(content: string) {
    const text = content.replace(/\r\n?/g, "\n");
    return /<\/?(?:p|br|div|span)\b[^>]*>/i.test(text) ? stripScreenplayHtml(text) : text;
}

/** Split a screenplay on its episode headings without rewriting the body. */
export function splitScriptForCanvas(content: string): SplitScript {
    const lines = prepare(content).split("\n");
    type Block = { number: number; title: string; heading: string; lines: string[] };
    const preface: string[] = [];
    let blocks: Block[] = [];
    for (const line of lines) {
        const heading = parseHeading(line);
        const current = blocks[blocks.length - 1];
        // A repeated number right away is usually a running page header.
        if (heading && heading.number !== current?.number) blocks.push({ ...heading, heading: line.trim(), lines: [] });
        else if (current) current.lines.push(line);
        else preface.push(line);
    }

    // Empty blocks come from a table of contents.
    blocks = blocks.filter((block) => block.lines.some((line) => line.trim()));

    // An outline listing every episode before the full script: keep the outline in the preface.
    const size = (list: Block[]) => list.reduce((sum, block) => sum + block.lines.join("\n").length, 0);
    const restart = blocks.findIndex((block, index) => index > 0 && block.number === blocks[0].number);
    if (restart > 1) {
        const first = blocks.slice(0, restart);
        const second = blocks.slice(restart);
        if (second.length > 1 && size(second) / second.length > (size(first) / first.length) * 1.5) {
            for (const block of first) preface.push(block.heading, ...block.lines);
            blocks = second;
        }
    }

    return {
        preface: preface.join("\n").trim(),
        episodes: blocks.map(({ lines: body, ...block }) => ({ ...block, body: body.join("\n").trim() })),
    };
}

// --- AI split ---

const AI_INPUT_BUDGET = 24_000;
const CUE = new RegExp(`第\\s*${CN_NUMBER}\\s*[集话話章回幕节節部]|episode|\\bep\\.?\\s*\\d|chapter|\\bact\\b|\\bpart\\b|^#{1,4}\\s|^\\d{1,3}\\s*[-–—.]\\s*\\d{1,3}\\b|^(?:INT|EXT)[.\\s/]|场次|场景|^(?:场|scene)\\s*\\d`, "i");

type Candidate = { index: number; text: string };

function pickCandidates(lines: string[]): Candidate[] {
    const all: Candidate[] = [];
    lines.forEach((line, index) => {
        const text = line.trim();
        if (text) all.push({ index, text });
    });
    const cost = (list: Candidate[], width: number) => list.reduce((sum, item) => sum + Math.min(item.text.length, width) + 8, 0);
    const clip = (list: Candidate[], width: number) => list.map((item) => ({ index: item.index, text: item.text.slice(0, width) }));
    if (cost(all, 60) <= AI_INPUT_BUDGET) return clip(all, 60);
    const cues = all.filter((item) => CUE.test(item.text));
    if (cues.length >= 2 && cost(cues, 50) <= AI_INPUT_BUDGET) return clip(cues, 50);
    // No usable structure: sample evenly so the model still sees the whole script.
    const pool = cues.length >= 2 ? cues : all;
    const step = Math.ceil(cost(pool, 40) / AI_INPUT_BUDGET);
    return clip(pool.filter((_, index) => index % step === 0), 40);
}

type AiStart = { line?: unknown; title?: unknown; isHeading?: unknown };

/** Insert episode headings at the given line indexes. Body text is never removed. */
export function insertEpisodeHeadings(lines: string[], starts: AiStart[], headingFor: (n: number) => string) {
    const byIndex = new Map<number, { title: string; isHeading: boolean }>();
    for (const start of starts) {
        const index = Number(start?.line) - 1;
        if (!Number.isInteger(index) || index < 0 || index >= lines.length) continue;
        byIndex.set(index, { title: String(start.title ?? "").replace(/\s+/g, " ").replace(/[。！？!?]+$/, "").trim().slice(0, 40).replace(/[。！？!?]+$/, ""), isHeading: start.isHeading === true });
    }
    const indexes = [...byIndex.keys()].sort((a, b) => a - b);
    if (indexes.length < 2) return "";
    const out = [lines.slice(0, indexes[0]).join("\n").trim()];
    indexes.forEach((index, position) => {
        const { title, isHeading } = byIndex.get(index)!;
        const original = lines[index].trim();
        const replace = isHeading && original.length <= 60;
        const name = title || (replace ? cleanHeading(original).slice(0, 40).replace(/[。！？!?]+$/, "") : "");
        const body = lines.slice(replace ? index + 1 : index, indexes[position + 1] ?? lines.length).join("\n").trim();
        out.push(`${headingFor(position + 1)}${name ? ` ${name}` : ""}\n${body}`);
    });
    return out.filter(Boolean).join("\n\n");
}

/** Ask a model where episodes begin. Returns the script with headings inserted, or "" when none were found. */
export async function splitScriptWithAi(params: { content: string; config: AiConfig; model: string; headingFor: (n: number) => string; signal?: AbortSignal }) {
    const lines = prepare(params.content).split("\n");
    const listing = pickCandidates(lines)
        .map((item) => `${item.index + 1}|${item.text}`)
        .join("\n");
    const prompt = [
        "以下是一份剧本的行摘录，格式为「行号|内容」，长剧本只摘录了部分行。请找出每一集从哪一行开始。",
        "1. 文中已有分集标记（含不规范写法、章节标题）时，按这些标记划分，isHeading 填 true。",
        "2. 没有分集标记时，根据场次编号（如 1-1、2-1）或剧情转折划分，isHeading 填 false。不要把每个场次都当成一集。",
        "3. 简介、人物小传等开篇资料留在第一集之前。",
        "4. title 用剧本原文的语言，可以留空。",
        '只输出 JSON：{"starts":[{"line":1,"title":"","isHeading":true}]}',
        "",
        listing,
    ].join("\n");
    const [{ requestImageQuestion }, { buildGenerationConfig }] = await Promise.all([
        import("@canvas/services/api/image"),
        import("@canvas/lib/canvas/canvas-generation-helpers"),
    ]);
    const config = buildGenerationConfig({ ...params.config, textModel: params.model, model: params.model }, undefined, "text");
    const reply = await requestImageQuestion(
        config,
        [
            { role: "system", content: "你是短剧剧本编辑，负责识别分集边界。只输出 JSON。" },
            { role: "user", content: prompt },
        ],
        () => undefined,
        { signal: params.signal },
    );
    const parsed = parseJsonReply<{ starts?: AiStart[] } | AiStart[]>(reply);
    const starts = Array.isArray(parsed) ? parsed : parsed?.starts;
    return insertEpisodeHeadings(lines, Array.isArray(starts) ? starts : [], params.headingFor);
}

// --- canvas layout ---

export type ScriptNodeInput = { title: string; content: string };

const NODE_WIDTH = 400;
const NODE_HEIGHT = 420;
// Leave room beside each episode for the nodes generated from it.
const GAP_X = 600;
const GAP_Y = 500;

/** Lay episodes out in a grid, beside existing nodes so nothing overlaps. */
export function buildScriptNodes(items: ScriptNodeInput[], existing: CanvasNodeData[], center: Position): CanvasNodeData[] {
    const columns = Math.min(items.length, Math.max(4, Math.min(10, Math.ceil(Math.sqrt(items.length * 1.6)))));
    const rows = Math.ceil(items.length / Math.max(1, columns));
    const width = columns * NODE_WIDTH + (columns - 1) * GAP_X;
    const height = rows * NODE_HEIGHT + (rows - 1) * GAP_Y;
    const left = existing.length ? Math.max(...existing.map((node) => node.position.x + node.width)) + GAP_X : center.x - width / 2;
    const top = existing.length ? Math.min(...existing.map((node) => node.position.y)) : center.y - height / 2;
    return items.map((item, index) => {
        const node = createCanvasNode(CanvasNodeType.Text, center, { content: item.content, status: "success" });
        return {
            ...node,
            id: `${node.id}-${index}`,
            title: item.title,
            width: NODE_WIDTH,
            height: NODE_HEIGHT,
            position: { x: left + (index % columns) * (NODE_WIDTH + GAP_X), y: top + Math.floor(index / columns) * (NODE_HEIGHT + GAP_Y) },
        };
    });
}
