/**
 * Bind a locally downloaded novel into creative pipelines:
 * style fingerprint, materials, chapter import, canon, fanfic / imitation / continuation.
 *
 * Long books: style/canon/imitation use spread sampling; material/chapters can full-index in batches.
 */
import { throwIfAborted } from "../abort";
import { artifactRevisionFromPaths, commitAtomicFileSet } from "../atomic-commit";
import type { ActionHandler, ActionResult, HarnessActionId } from "../contracts";
import { ensureNovelContinuityLedger } from "../ledger-ensure";
import {
    inspectLibraryBook,
    loadLibraryChapterBatch,
    loadLibraryReferenceSample,
    slugifyReferenceTitle,
    type LibrarySampleStrategy,
} from "../library-reference";
import { chapterPath, LONGFORM } from "../paths";
import { styleAnalyze, styleImport } from "./extra-ops";
import { continuationImport, fanficCreate, imitationCreate } from "./other-pipelines";
import { importCanon, ingestMaterial } from "./parity-ops";
import { importStory } from "./extra-production";

function fail(actionId: HarnessActionId, error: string): ActionResult {
    return { ok: false, capabilityId: "workspace", actionId, persistedPaths: [], error };
}

function ok(actionId: HarnessActionId, paths: string[], extra?: Partial<ActionResult>): ActionResult {
    return {
        ok: true,
        capabilityId: "workspace",
        actionId,
        persistedPaths: paths,
        artifactRevision: artifactRevisionFromPaths(paths),
        ...extra,
    };
}

export type ReferencePurpose =
    | "style"
    | "material"
    | "chapters"
    | "canon"
    | "import_story"
    | "imitation"
    | "fanfic"
    | "continuation";

function defaultStrategy(purpose: ReferencePurpose, args: Record<string, unknown>): LibrarySampleStrategy {
    const raw = String(args.strategy || "").toLowerCase();
    if (raw === "head" || raw === "spread" || raw === "range") return raw;
    if (purpose === "continuation") return "head";
    if (purpose === "chapters" || purpose === "material") return "spread";
    return "spread";
}

function wantsFullIndex(purpose: ReferencePurpose, args: Record<string, unknown>): boolean {
    if (args.fullIndex === false) return false;
    if (args.fullIndex === true) return true;
    return purpose === "material" || purpose === "chapters";
}

type SampleLike = Awaited<ReturnType<typeof loadLibraryReferenceSample>>;

async function persistReferenceCopy(env: Parameters<ActionHandler>[0], sample: SampleLike, purpose: string): Promise<string> {
    const slug = slugifyReferenceTitle(sample.title);
    const rel = `.minimalist/references/${slug}-${purpose}.md`;
    const header = [
        "---",
        `title: ${JSON.stringify(sample.title)}`,
        `author: ${JSON.stringify(sample.author)}`,
        `libraryPath: ${JSON.stringify(sample.path)}`,
        `purpose: ${purpose}`,
        `strategy: ${sample.strategy}`,
        `totalChapters: ${sample.totalChapters}`,
        `chaptersUsed: ${sample.chaptersUsed}`,
        `indexes: ${JSON.stringify(sample.chapterIndexes)}`,
        `truncated: ${sample.truncated}`,
        "---",
        "",
    ].join("\n");
    await env.files.writeText(rel, `${header}${sample.text}\n`);
    return rel;
}

export async function resolveReferenceSource(
    env: Parameters<ActionHandler>[0],
    args: Record<string, unknown>,
    purpose: ReferencePurpose = "style",
): Promise<{
    text: string;
    libraryPath?: string;
    workspacePath?: string;
    title?: string;
    author?: string;
    sampleMeta?: SampleLike;
}> {
    const direct = String(args.sourceText || args.content || "").trim();
    if (direct) return { text: direct, title: String(args.title || "") || undefined };

    const libraryPath = String(args.libraryPath || args.novelPath || args.tomatoPath || "").trim();
    if (libraryPath) {
        const sample = await loadLibraryReferenceSample(libraryPath, {
            chapterStart: args.chapterStart != null ? Number(args.chapterStart) : undefined,
            chapterEnd: args.chapterEnd != null ? Number(args.chapterEnd) : undefined,
            maxChars: args.maxChars != null ? Number(args.maxChars) : purpose === "style" ? 72_000 : 64_000,
            maxChapters: args.maxChapters != null ? Number(args.maxChapters) : purpose === "style" ? 24 : 16,
            strategy: defaultStrategy(purpose, args),
        });
        return {
            text: sample.text,
            libraryPath: sample.path,
            title: sample.title,
            author: sample.author,
            sampleMeta: sample,
        };
    }

    const sourcePath = String(args.sourcePath || args.from || "").trim();
    if (sourcePath && (await env.files.exists(sourcePath))) {
        return { text: await env.files.readText(sourcePath), workspacePath: sourcePath };
    }

    throw new Error("Provide sourceText, libraryPath (local novel), or sourcePath");
}

/** Full-book material shards for FTS (700+ chapters OK — never one LLM prompt). */
async function ingestLibraryMaterialsFull(
    env: Parameters<ActionHandler>[0],
    libraryPath: string,
    title: string,
    materialPurpose: string,
): Promise<ActionResult> {
    const book = await inspectLibraryBook(libraryPath);
    const total = book.chapters.length;
    const shardSize = 25;
    const slug = slugifyReferenceTitle(title || book.title);
    const paths: string[] = [];
    const summaries: string[] = [];

    for (let start = 0; start < total; start += shardSize) {
        throwIfAborted(env, "action_cancelled");
        env.onStage?.("bind_reference_novel", `材料 ${Math.min(start + shardSize, total)}/${total}`);
        const batch = await loadLibraryChapterBatch(libraryPath, start, shardSize);
        const body = batch
            .map((ch) => `# ${ch.title}\n\n${ch.body.slice(0, 12_000)}\n`)
            .join("\n");
        const part = Math.floor(start / shardSize) + 1;
        const path = `${LONGFORM.materialsDir}/${slug}_p${String(part).padStart(3, "0")}.md`;
        await env.files.writeText(
            path,
            `---\npurpose: ${materialPurpose}\nlibraryPath: ${JSON.stringify(libraryPath)}\nshard: ${part}\nchapters: ${start + 1}-${start + batch.length}\n---\n\n${body}\n`,
        );
        paths.push(path);
        summaries.push(`- part ${part}: 章 ${start + 1}–${start + batch.length}`);
    }

    const indexPath = `${LONGFORM.materialsDir}/_index.json`;
    const { rebuildMaterialsFts } = await import("../retrieval/fts-store");
    const fts = await rebuildMaterialsFts(env.files);
    await env.files.writeText(
        indexPath,
        JSON.stringify(
            {
                updatedAt: new Date().toISOString(),
                title: book.title,
                libraryPath,
                shards: paths.length,
                totalChapters: total,
                notes: summaries,
                ftsCount: fts.count,
            },
            null,
            2,
        ),
    );
    paths.push(indexPath, ...fts.paths);

    return ok("bind_reference_novel", [...new Set(paths)], {
        observations: [
            `Indexed「${book.title}」全部 ${total} 章为 ${paths.length - 1 - fts.paths.length} 个材料分片；写章时用 retrieve_material / 自动检索，不会整本进模型。`,
        ],
        meta: { purpose: "material", totalChapters: total, shards: Math.ceil(total / shardSize), fullIndex: true },
    });
}

/** Full-book chapter import in batches (resume-friendly). */
async function importLibraryChaptersFull(
    env: Parameters<ActionHandler>[0],
    libraryPath: string,
    title: string,
    resumeFrom = 0,
): Promise<ActionResult> {
    const book = await inspectLibraryBook(libraryPath);
    await ensureNovelContinuityLedger(env.files, title || book.title || "导入连载");
    const total = book.chapters.length;
    const batchSize = 40;
    const paths: string[] = [];
    const summaryLines: string[] = [];
    const startAt = Math.max(0, resumeFrom);

    for (let start = startAt; start < total; start += batchSize) {
        throwIfAborted(env, "action_cancelled");
        env.onStage?.("bind_reference_novel", `拆章 ${Math.min(start + batchSize, total)}/${total}`);
        const batch = await loadLibraryChapterBatch(libraryPath, start, batchSize);
        const mutations = batch.map((ch) => {
            const n = ch.index + 1;
            const body = ch.body.startsWith("#") ? `${ch.body.trim()}\n` : `# ${ch.title}\n\n${ch.body.trim()}\n`;
            return { path: chapterPath(n), content: body };
        });
        const commit = await commitAtomicFileSet(env.files, mutations);
        if (!commit.ok) return fail("bind_reference_novel", commit.error || "chapter batch commit failed");
        paths.push(...commit.written);
        for (const ch of batch) {
            summaryLines.push(`- 第${ch.index + 1}章 ${ch.title}：（导入，待重结算）`);
        }
    }

    const prev = (await env.files.exists(LONGFORM.summaries)) ? await env.files.readText(LONGFORM.summaries) : "";
    const summariesPath = LONGFORM.summaries;
    await env.files.writeText(summariesPath, `${prev.trim()}\n${summaryLines.join("\n")}\n`.replace(/^\n+/, ""));
    paths.push(summariesPath);

    return ok("bind_reference_novel", [...new Set(paths)], {
        observations: [
            `已从「${book.title}」导入 ${total - startAt} 章（全书 ${total} 章）。请对最新章跑 resync_chapter_state，再 write_chapters。`,
        ],
        meta: { purpose: "chapters", totalChapters: total, imported: total - startAt, fullIndex: true },
    });
}

export const bindReferenceNovel: ActionHandler = async (env, args) => {
    const purpose = String(args.purpose || args.mode || "style").toLowerCase() as ReferencePurpose;
    const libraryPath = String(args.libraryPath || args.novelPath || args.tomatoPath || "").trim();

    // Long-book full index paths — no giant sourceText / no single LLM context.
    if (libraryPath && wantsFullIndex(purpose, args)) {
        if (purpose === "material") {
            return ingestLibraryMaterialsFull(
                env,
                libraryPath,
                String(args.title || ""),
                String(args.materialPurpose || "reference"),
            );
        }
        if (purpose === "chapters") {
            return importLibraryChaptersFull(
                env,
                libraryPath,
                String(args.title || ""),
                Number(args.resumeFrom) || 0,
            );
        }
    }

    let resolved: Awaited<ReturnType<typeof resolveReferenceSource>>;
    try {
        resolved = await resolveReferenceSource(env, args, purpose);
    } catch (error) {
        return fail("bind_reference_novel", error instanceof Error ? error.message : String(error));
    }

    const sampleFallback: SampleLike = {
        path: resolved.libraryPath || resolved.workspacePath || "inline",
        title: resolved.title || String(args.title || "reference"),
        author: resolved.author || "",
        format: "md",
        text: resolved.text,
        chaptersUsed: 0,
        chapterIndexes: [],
        truncated: false,
        totalChapters: 0,
        strategy: defaultStrategy(purpose, args),
    };

    const refPath = await persistReferenceCopy(env, resolved.sampleMeta || sampleFallback, purpose);

    const nested = {
        ...args,
        sourceText: resolved.text,
        sourcePath: refPath,
        title: String(args.title || resolved.title || "参考作品"),
        source: args.source || "explicit",
    };

    const paths: string[] = [refPath];
    const observations: string[] = [
        resolved.sampleMeta
            ? `抽样 ${resolved.sampleMeta.chaptersUsed}/${resolved.sampleMeta.totalChapters} 章（策略 ${resolved.sampleMeta.strategy}）${resolved.sampleMeta.truncated ? " · 已截断" : ""} ·「${resolved.sampleMeta.title}」`
            : `Bound reference text (${resolved.text.length} chars).`,
    ];

    let child: ActionResult;

    switch (purpose) {
        case "style": {
            throwIfAborted(env, "action_cancelled");
            const analyzed = await styleAnalyze(env, { ...nested, autoImport: true });
            if (!analyzed.ok) {
                return {
                    ...analyzed,
                    actionId: "bind_reference_novel",
                    persistedPaths: [...paths, ...analyzed.persistedPaths],
                    observations,
                };
            }
            paths.push(...analyzed.persistedPaths);
            const imported = await styleImport(env, { ...nested, fingerprintPath: ".minimalist/style/fingerprint.md" });
            if (!imported.ok) {
                return {
                    ...imported,
                    actionId: "bind_reference_novel",
                    persistedPaths: [...paths, ...imported.persistedPaths],
                    observations,
                };
            }
            paths.push(...imported.persistedPaths);
            observations.push("文风指纹已分析并写入 writing-rules / style-sample。");
            child = imported;
            break;
        }
        case "material": {
            child = await ingestMaterial(env, {
                ...nested,
                title: slugifyReferenceTitle(String(nested.title)),
                purpose: String(args.materialPurpose || "style"),
            });
            break;
        }
        case "chapters": {
            // Sample-only fallback when fullIndex disabled.
            const { importChapters } = await import("./parity-ops");
            child = await importChapters(env, nested);
            break;
        }
        case "canon": {
            child = await importCanon(env, nested);
            break;
        }
        case "import_story": {
            child = await importStory(env, nested);
            break;
        }
        case "imitation": {
            child = await imitationCreate(env, { ...nested, mode: "imitation" });
            break;
        }
        case "fanfic": {
            child = await fanficCreate(env, {
                ...nested,
                mode: String(args.fanficMode || "canon"),
            });
            break;
        }
        case "continuation": {
            child = await continuationImport(env, nested);
            break;
        }
        default:
            return fail(
                "bind_reference_novel",
                `Unknown purpose: ${purpose}. Use style|material|chapters|canon|import_story|imitation|fanfic|continuation`,
            );
    }

    if (!child.ok) {
        return {
            ...child,
            actionId: "bind_reference_novel",
            persistedPaths: [...new Set([...paths, ...child.persistedPaths])],
            observations: [...observations, ...(child.observations || [])],
            meta: {
                ...(child.meta || {}),
                purpose,
                libraryPath: resolved.libraryPath,
                referencePath: refPath,
                sample: resolved.sampleMeta
                    ? {
                          chaptersUsed: resolved.sampleMeta.chaptersUsed,
                          totalChapters: resolved.sampleMeta.totalChapters,
                          strategy: resolved.sampleMeta.strategy,
                          truncated: resolved.sampleMeta.truncated,
                      }
                    : undefined,
            },
        };
    }

    paths.push(...child.persistedPaths);

    if (purpose === "style" || purpose === "canon") {
        const link = await ingestMaterial(env, {
            title: `ref_${slugifyReferenceTitle(String(nested.title))}`,
            sourceText: resolved.text.slice(0, 24_000),
            purpose: purpose === "canon" ? "canon" : "style",
            source: "explicit",
        }).catch(() => null);
        if (link?.ok) {
            paths.push(...link.persistedPaths);
            observations.push("抽样正文已写入材料库，写章时可 FTS 检索。");
        }
    }

    return ok("bind_reference_novel", [...new Set(paths)], {
        observations: [...observations, ...(child.observations || [])],
        meta: {
            purpose,
            libraryPath: resolved.libraryPath,
            referencePath: refPath,
            childAction: child.actionId,
            title: nested.title,
            sample: resolved.sampleMeta
                ? {
                      chaptersUsed: resolved.sampleMeta.chaptersUsed,
                      totalChapters: resolved.sampleMeta.totalChapters,
                      strategy: resolved.sampleMeta.strategy,
                      truncated: resolved.sampleMeta.truncated,
                      author: resolved.sampleMeta.author,
                  }
                : undefined,
        },
    });
};

export async function injectLibrarySourceArgs(
    env: Parameters<ActionHandler>[0],
    args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
    if (args.sourceText || args.content) return args;
    if (!args.libraryPath && !args.novelPath && !args.tomatoPath) return args;
    const resolved = await resolveReferenceSource(env, args, "style");
    const refPath = await persistReferenceCopy(
        env,
        resolved.sampleMeta || {
            path: resolved.libraryPath || "inline",
            title: resolved.title || "reference",
            author: resolved.author || "",
            format: "md",
            text: resolved.text,
            chaptersUsed: 0,
            chapterIndexes: [],
            truncated: false,
            totalChapters: 0,
            strategy: "spread",
        },
        "inline",
    );
    return {
        ...args,
        sourceText: resolved.text,
        sourcePath: args.sourcePath || refPath,
        title: args.title || resolved.title,
        _libraryMeta: resolved.sampleMeta,
    };
}
