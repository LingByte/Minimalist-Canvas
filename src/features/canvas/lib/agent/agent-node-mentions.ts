import i18n from "@canvas/i18n";
import type { CanvasAgentSnapshot } from "@canvas/lib/canvas/canvas-agent-ops";
import type { CanvasResourceKind, CanvasResourceReference } from "@canvas/lib/canvas/canvas-resource-references";
import { normalizeStoryboard } from "@canvas/lib/canvas/canvas-storyboard";
import { getNodeDefinition } from "@canvas/lib/canvas/node-registry";
import type { AgentCanvasReference } from "@canvas/stores/use-agent-store";
import { CanvasNodeType, type CanvasNodeData } from "@canvas/types/canvas";

const MAX_LABEL_CHARS = 24;
const TEXT_BUDGET = 40_000;
const MAX_NODE_TEXT = 20_000;
const MAX_IMAGES = 4;
const IMAGE_EDGE = 1024;

const MEDIA_KINDS = new Set<string>(["image", "video", "audio"]);

function nodeKind(node: CanvasNodeData): CanvasResourceKind {
    if (MEDIA_KINDS.has(node.type)) return node.type as CanvasResourceKind;
    return getNodeDefinition(node.type)?.resource?.(node)?.kind || "text";
}

function nodePrompt(node: CanvasNodeData) {
    return String(node.metadata?.composerContent || node.metadata?.prompt || "").trim();
}

function nodeText(node: CanvasNodeData) {
    if (node.type === CanvasNodeType.Script) {
        return normalizeStoryboard(node.metadata?.storyboard)
            .rows.map((row) => `${row.shotNumber}. (${row.durationSeconds}s) ${row.plotDescription || ""}`)
            .join("\n");
    }
    if (node.type === CanvasNodeType.Text) return String(node.metadata?.content || "").trim();
    const resource = getNodeDefinition(node.type)?.resource?.(node);
    return resource?.kind === "text" ? String(resource.text || "").trim() : "";
}

function nodeMedia(node: CanvasNodeData) {
    if (MEDIA_KINDS.has(node.type)) return node.metadata?.content || "";
    const resource = getNodeDefinition(node.type)?.resource?.(node);
    return resource && resource.kind !== "text" ? resource.url || "" : "";
}

export function nodeTypeLabel(type: string) {
    return i18n.t(`agent.composer.mentions.nodeType.${type}`, { defaultValue: i18n.t("agent.composer.mentions.nodeType.other") });
}

/** Every canvas node can be mentioned, including empty ones; selected nodes come first. */
export function buildAgentNodeMentions(snapshot: Pick<CanvasAgentSnapshot, "nodes" | "selectedNodeIds"> | null | undefined): CanvasResourceReference[] {
    if (!snapshot) return [];
    const selected = new Set(snapshot.selectedNodeIds || []);
    const used = new Set<string>();
    const mentions = snapshot.nodes.map((node): CanvasResourceReference => {
        const title = (node.title || "").replace(/\s+/g, " ").trim() || nodeTypeLabel(node.type);
        // `@` and `$` would be read back as mention or skill markers.
        const clean = title.replace(/[@＠$]/g, "").trim() || nodeTypeLabel(node.type);
        const base = clean.length > MAX_LABEL_CHARS ? `${clean.slice(0, MAX_LABEL_CHARS - 1).trim()}…` : clean;
        let label = base;
        for (let n = 2; used.has(label); n += 1) label = `${base}#${n}`;
        used.add(label);
        const kind = nodeKind(node);
        return {
            id: node.id,
            nodeId: node.id,
            kind,
            nodeType: node.type,
            label,
            title,
            previewUrl: nodeMedia(node) || undefined,
            text: nodeText(node) || nodePrompt(node) || undefined,
            active: selected.has(node.id),
        };
    });
    return [...mentions.filter((item) => item.active), ...mentions.filter((item) => !item.active)];
}

export function filterAgentNodeMentions(mentions: CanvasResourceReference[], query: string) {
    const q = query.trim().toLowerCase();
    if (!q) return mentions;
    const rank = (item: CanvasResourceReference) => {
        const title = item.title.toLowerCase();
        const label = item.label.toLowerCase();
        if (title === q || label === q) return 0;
        if (title.startsWith(q)) return 1;
        if (title.includes(q) || label.includes(q)) return 2;
        if (`${item.nodeType} ${nodeTypeLabel(item.nodeType || "")}`.toLowerCase().includes(q)) return 3;
        return (item.text || "").toLowerCase().includes(q) ? 4 : -1;
    };
    return mentions
        .map((item) => ({ item, score: rank(item) }))
        .filter(({ score }) => score >= 0)
        .sort((a, b) => a.score - b.score)
        .map(({ item }) => item);
}

/** Threads live in localStorage, so only the identity of the node is kept. */
export function toMessageMention({ nodeId, label, title, kind, nodeType }: AgentCanvasReference): AgentCanvasReference {
    return { nodeId, label, title, kind, nodeType };
}

export function stripAgentMentions(text: string, mentions: AgentCanvasReference[]) {
    return [...mentions]
        .sort((a, b) => b.label.length - a.label.length)
        .reduce((rest, item) => rest.split(`@${item.label}`).join(" "), text)
        .trim();
}

export function mentionHistoryBlock(mentions: AgentCanvasReference[] | undefined) {
    if (!mentions?.length) return "";
    return `[Mentioned canvas nodes: ${mentions.map((item) => `@${item.label} = nodeId ${item.nodeId}`).join("; ")}]`;
}

export function mentionContextBlock(mentions: AgentCanvasReference[], snapshot: CanvasAgentSnapshot, imageNodeIds: string[] = []) {
    const byId = new Map(snapshot.nodes.map((node) => [node.id, node]));
    const budget = Math.max(500, Math.min(MAX_NODE_TEXT, Math.floor(TEXT_BUDGET / Math.max(1, mentions.length))));
    const clip = (value: string) => (value.length > budget ? `${value.slice(0, budget)}…[truncated, ${value.length} chars total]` : value);
    const brief = (id: string) => {
        const node = byId.get(id);
        return node ? { nodeId: id, type: node.type, title: node.title } : { nodeId: id };
    };
    const details = mentions.flatMap((mention) => {
        const node = byId.get(mention.nodeId);
        if (!node) return [];
        const meta = node.metadata || {};
        const prompt = nodePrompt(node);
        const text = node.type === CanvasNodeType.Script ? "" : nodeText(node);
        const upstream = snapshot.connections.filter((c) => c.toNodeId === node.id).map((c) => brief(c.fromNodeId));
        const downstream = snapshot.connections.filter((c) => c.fromNodeId === node.id).map((c) => brief(c.toNodeId));
        const children = node.type === CanvasNodeType.Group ? snapshot.nodes.filter((n) => n.metadata?.groupId === node.id).map((n) => brief(n.id)) : [];
        const imageIndex = imageNodeIds.indexOf(node.id);
        return [
            {
                mention: `@${mention.label}`,
                nodeId: node.id,
                type: node.type,
                title: node.title,
                x: Math.round(node.position.x),
                y: Math.round(node.position.y),
                w: Math.round(node.width),
                h: Math.round(node.height),
                status: meta.status,
                model: meta.model,
                prompt: clip(prompt),
                ...(text && text !== prompt ? { content: clip(text) } : {}),
                ...(MEDIA_KINDS.has(node.type) ? { hasMedia: Boolean(meta.content) } : {}),
                ...(imageIndex >= 0 ? { attachedImage: imageIndex + 1 } : {}),
                ...(node.type === CanvasNodeType.Script ? { storyboardRows: normalizeStoryboard(meta.storyboard).rows } : {}),
                ...(children.length ? { children } : {}),
                ...(upstream.length ? { upstream } : {}),
                ...(downstream.length ? { downstream } : {}),
            },
        ];
    });
    return [
        "[Canvas nodes the user @-mentioned in this message]",
        "These are the intended targets. Their full details are below, even if they are missing from the compact canvas context. Use these exact nodeId values in tool calls; do not guess by title.",
        imageNodeIds.length ? "attachedImage is the 1-based position of that node's picture among the images attached for mentioned nodes (they follow any uploaded images)." : "",
        JSON.stringify(details),
    ]
        .filter(Boolean)
        .join("\n");
}

/** Downscaled pictures of mentioned image nodes; unreadable ones are skipped. */
export async function loadMentionImages(mentions: AgentCanvasReference[], snapshot: CanvasAgentSnapshot) {
    const nodes = mentions
        .map((mention) => snapshot.nodes.find((node) => node.id === mention.nodeId))
        .filter((node): node is CanvasNodeData => Boolean(node && node.type === CanvasNodeType.Image && node.metadata?.content))
        .slice(0, MAX_IMAGES);
    const loaded = await Promise.all(
        nodes.map(async (node) => {
            try {
                const url = await Promise.race([
                    downscaleImage(node),
                    new Promise<string>((resolve) => setTimeout(() => resolve(""), 8000)),
                ]);
                return url ? [{ nodeId: node.id, url }] : [];
            } catch {
                return [];
            }
        }),
    );
    return loaded.flat();
}

async function downscaleImage(node: CanvasNodeData) {
    const { imageToDataUrl } = await import("@canvas/services/image-storage");
    const source = await imageToDataUrl({ storageKey: node.metadata?.storageKey, url: node.metadata?.content });
    if (!source.startsWith("data:image/")) return "";
    const image = new Image();
    image.src = source;
    await image.decode();
    const scale = Math.min(1, IMAGE_EDGE / Math.max(image.naturalWidth, image.naturalHeight, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return "";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
}
