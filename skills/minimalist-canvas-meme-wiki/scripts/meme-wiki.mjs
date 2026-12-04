#!/usr/bin/env node
/**
 * Query the bundled Chinese meme wiki JSON (offline, zero npm deps, Node >= 18).
 *
 *   node meme-wiki.mjs lookup "绝绝子"
 *   node meme-wiki.mjs search "抽象" --limit 6
 *   node meme-wiki.mjs pack "校园" --limit 8
 *   node meme-wiki.mjs pack "职场" --tags "上班,领导"
 *   node meme-wiki.mjs stats
 *
 * Data file (default): ../assets/meme-wiki.json
 * Override with --data <path> or MEME_WIKI_JSON.
 */
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA = join(__dirname, "../assets/meme-wiki.json");
const DEFAULT_SEARCH_LIMIT = 6;
const DEFAULT_PACK_LIMIT = 6;
const MAX_LIMIT = 12;

function usage() {
  return `Usage:
  node meme-wiki.mjs lookup <query>
  node meme-wiki.mjs search <query> [--limit 6]
  node meme-wiki.mjs pack <theme> [--limit 8] [--tags "校园,青春"]
  node meme-wiki.mjs stats

Env / flags:
  MEME_WIKI_JSON / --data <path>   wiki JSON (default: ${DEFAULT_DATA})
  --json                           print raw JSON instead of text cards
`;
}

function parseArgs(argv) {
  const args = { _: [], json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--json") {
      args.json = true;
      continue;
    }
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) args[key] = true;
      else {
        args[key] = next;
        i += 1;
      }
    } else args._.push(token);
  }
  return args;
}

function clampLimit(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(MAX_LIMIT, Math.round(n)));
}

function truncate(value, max) {
  const text = String(value || "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

function splitTags(value) {
  return String(value || "")
    .split(/[,，、|/]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

function normalizeEntry(item) {
  const title = String(item?.title || "").trim();
  if (!title) return null;
  return {
    title,
    slug: String(item.slug || "").trim(),
    tags: String(item.tags || ""),
    usage: String(item.usage || ""),
    origin: String(item.origin || ""),
    other: String(item.other || ""),
    summary: String(item.summary || ""),
    aliases: String(item.aliases || ""),
  };
}

function buildIndex(entries) {
  const byTitle = new Map();
  const bySlug = new Map();
  const byAlias = new Map();
  for (const entry of entries) {
    byTitle.set(entry.title.toLowerCase(), entry);
    if (entry.slug) bySlug.set(entry.slug.toLowerCase(), entry);
    if (!entry.aliases) continue;
    for (const alias of entry.aliases.split(/[,，]/)) {
      const key = alias.trim().toLowerCase();
      if (key && !byAlias.has(key)) byAlias.set(key, entry);
    }
  }
  return { entries, byTitle, bySlug, byAlias };
}

async function loadIndex(dataPath) {
  const raw = await readFile(dataPath, "utf8");
  const payload = JSON.parse(raw);
  const items = Array.isArray(payload) ? payload : Array.isArray(payload.items) ? payload.items : [];
  const entries = items.map(normalizeEntry).filter(Boolean);
  return {
    meta: {
      source: payload?.source || "",
      builtAt: payload?.builtAt || "",
      count: Number(payload?.count) || entries.length,
      path: dataPath,
    },
    ...buildIndex(entries),
  };
}

function toHit(entry, score) {
  return {
    title: entry.title,
    slug: entry.slug,
    tags: entry.tags,
    aliases: entry.aliases,
    usage: truncate(entry.usage || entry.summary || entry.origin, 180),
    summary: truncate(entry.summary || entry.origin, 140),
    score,
  };
}

function matchEntry(index, query) {
  const q = String(query || "").trim();
  if (!q) return null;
  const lower = q.toLowerCase();
  const exact = index.byTitle.get(lower) || index.bySlug.get(lower) || index.byAlias.get(lower);
  if (exact) return exact;

  const prefixes = index.entries
    .filter((item) => item.title.toLowerCase().startsWith(lower))
    .sort((a, b) => a.title.length - b.title.length);
  if (prefixes[0]) return prefixes[0];

  const contained = index.entries
    .filter((item) => item.title.length >= 2 && lower.includes(item.title.toLowerCase()))
    .sort((a, b) => b.title.length - a.title.length);
  if (contained[0]) return contained[0];

  const shortAscii = q.length >= 2 && /^[0-9a-z]+$/i.test(q);
  if (q.length >= 3 || shortAscii) {
    const partial = index.entries
      .filter((item) => item.title.toLowerCase().includes(lower))
      .sort((a, b) => a.title.length - b.title.length);
    if (partial[0]) return partial[0];
  }
  return null;
}

function scoreEntry(entry, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return 0;
  const title = entry.title.toLowerCase();
  const slug = entry.slug.toLowerCase();
  const aliases = entry.aliases.toLowerCase();
  const tags = entry.tags.toLowerCase();
  const haystack = `${entry.summary} ${entry.usage} ${entry.origin}`.toLowerCase();
  let score = 0;

  if (title === q || slug === q) score += 100;
  else if (title.startsWith(q) || slug.startsWith(q)) score += 70;
  else if (title.includes(q) || slug.includes(q)) score += 48;

  if (aliases) {
    const parts = aliases
      .split(/[,，]/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.includes(q)) score += 90;
    else if (parts.some((part) => part.startsWith(q))) score += 55;
    else if (parts.some((part) => part.includes(q) || q.includes(part))) score += 30;
  }

  if (tags.includes(q)) score += 36;
  else if (splitTags(entry.tags).some((tag) => tag.includes(q) || q.includes(tag))) score += 28;

  if (haystack.includes(q)) score += 12;
  if (q.length >= 2 && title.length >= 2 && q.includes(title)) score += 40;
  return score;
}

function searchEntries(entries, query, limit = DEFAULT_SEARCH_LIMIT) {
  const q = String(query || "").trim();
  if (!q) return [];
  const capped = clampLimit(limit, DEFAULT_SEARCH_LIMIT);
  return entries
    .map((entry) => ({ entry, score: scoreEntry(entry, q) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.title.length - b.entry.title.length)
    .slice(0, capped)
    .map((item) => toHit(item.entry, item.score));
}

function packEntries(entries, theme, limit = DEFAULT_PACK_LIMIT, extraTags = "") {
  const q = String(theme || "").trim();
  const capped = clampLimit(limit, DEFAULT_PACK_LIMIT);
  const wanted = [...splitTags(q), ...splitTags(extraTags)];
  if (!q && !wanted.length) return [];

  const scored = entries
    .map((entry) => {
      const tags = splitTags(entry.tags);
      let score = scoreEntry(entry, q);
      for (const tag of wanted) {
        if (tags.some((item) => item === tag || item.includes(tag) || tag.includes(item))) score += 42;
      }
      if (/校园|学生|上课/.test(q) && /校园|学生|青春|上课/.test(entry.tags)) score += 18;
      if (/职场|上班|办公室/.test(q) && /职场|上班|办公|领导/.test(entry.tags)) score += 18;
      if (/抽象|发疯|无厘头/.test(q) && /抽象|发疯|无厘头|沙雕/.test(`${entry.tags}${entry.summary}${entry.usage}`)) {
        score += 18;
      }
      if (/短视频|抖音|二创/.test(q) && /短视频|抖音|二创|视频梗/.test(entry.tags)) score += 18;
      return { entry, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.title.length - b.entry.title.length);

  const picked = [];
  const seenTitles = new Set();
  for (const item of scored) {
    const key = item.entry.title.toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    picked.push(toHit(item.entry, item.score));
    if (picked.length >= capped) break;
  }
  return picked;
}

function formatEntry(entry) {
  const lines = [`[梗百科]「${entry.title}」`];
  if (entry.aliases.trim()) lines.push(`别名：${truncate(entry.aliases, 120)}`);
  if (entry.tags.trim()) lines.push(`标签：${truncate(entry.tags, 160)}`);
  if (entry.usage.trim()) lines.push(`怎么用 / 怎么接：\n${truncate(entry.usage, 900)}`);
  const meaning = entry.summary.trim() || entry.origin.trim();
  if (meaning) lines.push(`出处与含义：\n${truncate(meaning, 700)}`);
  if (entry.origin.trim() && entry.summary.trim() && entry.origin.trim() !== entry.summary.trim()) {
    lines.push(`来源补充：\n${truncate(entry.origin, 500)}`);
  }
  return lines.join("\n");
}

function formatHits(hits, heading) {
  if (!hits.length) return "";
  const lines = [`[梗百科·${heading}] 共 ${hits.length} 条（精简卡，写进正文/分镜时先接梗别科普）`];
  hits.forEach((hit, index) => {
    lines.push(`${index + 1}. 「${hit.title}」${hit.tags ? ` · ${truncate(hit.tags, 40)}` : ""}`);
    if (hit.usage) lines.push(`   怎么用：${hit.usage}`);
    else if (hit.summary) lines.push(`   含义：${hit.summary}`);
  });
  lines.push("", "选用时：每段/每镜最多绑 1 个主梗，把接梗方式写进对白或动作，不要堆百科解释。");
  return lines.join("\n");
}

function resolveDataPath(args) {
  const fromFlag = args.data || process.env.MEME_WIKI_JSON;
  if (!fromFlag) return DEFAULT_DATA;
  return isAbsolute(String(fromFlag)) ? String(fromFlag) : resolve(process.cwd(), String(fromFlag));
}

function printResult(asJson, payload) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }
  process.stdout.write(`${payload.text || ""}\n`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const [command, ...rest] = args._;
  if (!command || command === "help" || command === "-h" || command === "--help") {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const dataPath = resolveDataPath(args);
  const index = await loadIndex(dataPath);
  const query = rest.join(" ").trim() || String(args.query || "").trim();

  if (command === "stats") {
    const payload = {
      ok: true,
      ...index.meta,
      entryCount: index.entries.length,
      text: `[梗百科] ${index.entries.length} 条 · ${index.meta.path}`,
    };
    printResult(args.json, payload);
    return;
  }

  if (command === "lookup") {
    if (!query) {
      printResult(args.json, {
        ok: true,
        mode: "lookup",
        found: false,
        text: "要查什么？请提供梗名、缩写或黑话。",
      });
      process.exitCode = 1;
      return;
    }
    const entry = matchEntry(index, query);
    if (!entry) {
      const suggestions = searchEntries(index.entries, query, 4);
      printResult(args.json, {
        ok: true,
        mode: "lookup",
        query,
        found: false,
        hits: suggestions,
        text: suggestions.length
          ? `词库里没有精确命中「${query}」。相近候选：\n${formatHits(suggestions, "候选")}`
          : `词库里没收录「${query}」。别硬解释——说不知道，或反问「这什么梗」。`,
      });
      return;
    }
    printResult(args.json, {
      ok: true,
      mode: "lookup",
      query,
      found: true,
      entry,
      text: `${formatEntry(entry)}`,
    });
    return;
  }

  if (command === "search") {
    if (!query) {
      printResult(args.json, { ok: true, mode: "search", found: false, text: "请提供搜索关键词。" });
      process.exitCode = 1;
      return;
    }
    const hits = searchEntries(index.entries, query, args.limit ?? DEFAULT_SEARCH_LIMIT);
    printResult(args.json, {
      ok: true,
      mode: "search",
      query,
      found: hits.length > 0,
      hits,
      text: hits.length
        ? formatHits(hits, "搜索")
        : `没有搜到跟「${query}」接近的梗。换个关键词，或改用 pack 按题材组包。`,
    });
    return;
  }

  if (command === "pack") {
    if (!query) {
      printResult(args.json, {
        ok: true,
        mode: "pack",
        found: false,
        text: "要组什么题材的梗包？例如：校园、职场、抽象、短视频。",
      });
      process.exitCode = 1;
      return;
    }
    const hits = packEntries(index.entries, query, args.limit ?? DEFAULT_PACK_LIMIT, args.tags || "");
    printResult(args.json, {
      ok: true,
      mode: "pack",
      query,
      found: hits.length > 0,
      hits,
      text: hits.length
        ? formatHits(hits, `题材包·${query}`)
        : `没有组成「${query}」题材包。试试：校园 / 职场 / 抽象 / 短视频，或先 search。`,
    });
    return;
  }

  process.stderr.write(`Unknown command: ${command}\n\n${usage()}\n`);
  process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
