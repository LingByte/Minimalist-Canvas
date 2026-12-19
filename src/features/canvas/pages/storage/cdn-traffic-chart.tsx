import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@canvas/components/ui/empty-state";
import type { CdnTrafficPoint } from "@canvas/lib/object-storage/cdn-traffic";
import { cn } from "@canvas/lib/utils";

export type CdnChartLine = {
    key: string;
    label: string;
    color: string;
    points: CdnTrafficPoint[];
};

type Props = {
    lines: CdnChartLine[];
    className?: string;
    emptyLabel: string;
};

const DASH: Record<string, string | undefined> = {
    cdn: undefined,
    download: "8 5",
    upload: "2.2 4.2",
    origin: "11 4 2.4 4",
};

function formatTraffic(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const digits = value >= 100 || unit === 0 ? 0 : value >= 10 ? 1 : 2;
    return `${value.toFixed(digits)} ${units[unit]}`;
}

function niceMax(value: number) {
    if (!Number.isFinite(value) || value <= 0) return 1;
    const exp = Math.floor(Math.log10(value));
    const base = 10 ** exp;
    const scaled = value / base;
    const nice = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
    return nice * base;
}

function seriesPeak(points: CdnTrafficPoint[]) {
    return points.reduce((max, point) => Math.max(max, point.bytes || 0), 0);
}

/** Monotone cubic keeps traffic spikes readable without the overshoot of a generic spline. */
function curvePath(coords: Array<{ x: number; y: number }>) {
    if (coords.length < 2) {
        return coords.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ");
    }
    const n = coords.length;
    const dx: number[] = [];
    const slopes: number[] = [];
    for (let i = 0; i < n - 1; i += 1) {
        dx[i] = coords[i + 1].x - coords[i].x;
        slopes[i] = dx[i] ? (coords[i + 1].y - coords[i].y) / dx[i] : 0;
    }
    const tangents = [slopes[0]];
    for (let i = 1; i < n - 1; i += 1) {
        tangents[i] = slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
    }
    tangents[n - 1] = slopes[n - 2];
    for (let i = 0; i < n - 1; i += 1) {
        if (Math.abs(slopes[i]) < 1e-8) {
            tangents[i] = 0;
            tangents[i + 1] = 0;
            continue;
        }
        const a = tangents[i] / slopes[i];
        const b = tangents[i + 1] / slopes[i];
        const sum = a * a + b * b;
        if (sum > 9) {
            const tau = 3 / Math.sqrt(sum);
            tangents[i] = tau * a * slopes[i];
            tangents[i + 1] = tau * b * slopes[i];
        }
    }
    let path = `M${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
    for (let i = 0; i < n - 1; i += 1) {
        const from = coords[i];
        const to = coords[i + 1];
        const c1x = from.x + dx[i] / 3;
        const c1y = from.y + (tangents[i] * dx[i]) / 3;
        const c2x = to.x - dx[i] / 3;
        const c2y = to.y - (tangents[i + 1] * dx[i]) / 3;
        path += ` C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${to.x.toFixed(2)} ${to.y.toFixed(2)}`;
    }
    return path;
}

function sparklinePath(points: CdnTrafficPoint[], width: number, height: number) {
    if (!points.length) return "";
    const max = Math.max(...points.map((point) => point.bytes || 0), 1);
    const coords = points.map((point, index) => ({
        x: points.length <= 1 ? width / 2 : (index / (points.length - 1)) * width,
        y: height - ((point.bytes || 0) / max) * (height - 2) - 1,
    }));
    return curvePath(coords);
}

export function CdnTrafficChart({ lines, className, emptyLabel }: Props) {
    const { t } = useTranslation();
    const chartId = useId().replace(/:/g, "");
    const [hoverIndex, setHoverIndex] = useState<number | null>(null);
    const [hidden, setHidden] = useState<Record<string, boolean>>({});

    const visibleLines = useMemo(
        () => lines.filter((line) => line.points.length > 0 && !hidden[line.key]),
        [hidden, lines],
    );

    const timeline = useMemo(() => {
        const set = new Set<string>();
        for (const line of lines) {
            for (const point of line.points) if (point.time) set.add(point.time);
        }
        return [...set].sort();
    }, [lines]);

    const width = 980;
    const height = 300;
    const peaks = visibleLines.map((line) => seriesPeak(line.points));
    const globalPeak = Math.max(...peaks, 1);
    const dualAxis = visibleLines.some((line) => {
        const peak = seriesPeak(line.points);
        return peak > 0 && peak * 3 < globalPeak;
    });
    const pad = { top: 30, right: dualAxis ? 78 : 24, bottom: 48, left: 76 };
    const innerW = width - pad.left - pad.right;
    const innerH = height - pad.top - pad.bottom;

    const { mapped, yTicks, rightTicks, xLabels } = useMemo(() => {
        const leftLines = dualAxis
            ? visibleLines.filter((line) => seriesPeak(line.points) * 3 >= globalPeak || seriesPeak(line.points) <= 0)
            : visibleLines;
        const rightLines = dualAxis ? visibleLines.filter((line) => !leftLines.includes(line)) : [];
        const leftMax = niceMax(Math.max(...leftLines.map((line) => seriesPeak(line.points)), 1));
        const rightMax = niceMax(Math.max(...rightLines.map((line) => seriesPeak(line.points)), 1));
        const axisOf = (line: CdnChartLine) => (rightLines.includes(line) ? "right" : "left");
        const mappedLines = visibleLines.map((line) => {
            const axis = axisOf(line);
            const max = axis === "right" ? rightMax : leftMax;
            const byTime = new Map(line.points.map((point) => [point.time, point.bytes]));
            const coords = timeline.map((time, index) => {
                const bytes = byTime.get(time) || 0;
                const x = pad.left + (timeline.length <= 1 ? innerW / 2 : (index / (timeline.length - 1)) * innerW);
                const y = pad.top + innerH - (bytes / max) * innerH;
                return { x, y, time, bytes };
            });
            const path = curvePath(coords);
            const area =
                coords.length > 0
                    ? `${path} L${coords.at(-1)!.x.toFixed(2)} ${(pad.top + innerH).toFixed(2)} L${coords[0].x.toFixed(2)} ${(pad.top + innerH).toFixed(2)} Z`
                    : "";
            const peak = coords.reduce((best, point) => (point.bytes > best.bytes ? point : best), coords[0] || { x: 0, y: 0, time: "", bytes: 0 });
            return { ...line, axis, coords, path, area, peak };
        });
        const ticksFor = (max: number) =>
            [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
                y: pad.top + innerH * (1 - ratio),
                label: formatTraffic(max * ratio),
            }));
        return {
            mapped: mappedLines,
            yTicks: ticksFor(leftMax),
            rightTicks: dualAxis ? ticksFor(rightMax) : [],
            xLabels: pickXLabels(timeline),
        };
    }, [dualAxis, globalPeak, innerH, innerW, pad.left, pad.top, timeline, visibleLines]);

    if (!timeline.length || !lines.some((line) => line.points.length)) {
        return (
            <div
                className={cn(
                    "flex h-full min-h-[220px] items-center justify-center rounded-[24px] border border-dashed border-stone-300/80 dark:border-stone-700",
                    className,
                )}
            >
                <EmptyState compact description={emptyLabel} />
            </div>
        );
    }

    const hoverX =
        hoverIndex == null || !timeline.length
            ? null
            : pad.left + (timeline.length <= 1 ? innerW / 2 : (hoverIndex / (timeline.length - 1)) * innerW);
    const tooltipLeft = hoverX == null ? 16 : Math.min(Math.max((hoverX / width) * 100, 14), 72);
    const fillKey = mapped.find((line) => line.key === "cdn")?.key || mapped[0]?.key;

    return (
        <div
            className={cn(
                "relative flex h-full min-h-[20rem] flex-col overflow-hidden rounded-[24px] border border-stone-200/70 bg-[radial-gradient(900px_240px_at_8%_-18%,rgba(99,102,241,0.16),transparent_52%),radial-gradient(720px_220px_at_92%_0%,rgba(16,185,129,0.10),transparent_46%),linear-gradient(180deg,#ffffff_0%,#f4f6fb_100%)] shadow-[0_22px_48px_-30px_rgba(15,23,42,0.5)] dark:border-white/10 dark:bg-[radial-gradient(820px_240px_at_6%_-16%,rgba(129,140,248,0.22),transparent_50%),radial-gradient(640px_200px_at_96%_8%,rgba(52,211,153,0.12),transparent_46%),linear-gradient(180deg,#0b0c11_0%,#12141c_100%)]",
                className,
            )}
        >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200/60 px-4 py-3 dark:border-white/5">
                <div>
                    <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-stone-400">{t("storageManager.cdnTrendTitle")}</div>
                    {dualAxis ? <div className="mt-1 text-[11px] text-stone-400">{t("storageManager.cdnDualAxisHint")}</div> : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    {lines.map((line) => {
                        const off = hidden[line.key];
                        const total = line.points.reduce((sum, point) => sum + (point.bytes || 0), 0);
                        const empty = !line.points.length;
                        const spark = sparklinePath(line.points, 52, 16);
                        return (
                            <button
                                key={line.key}
                                type="button"
                                disabled={empty}
                                className={cn(
                                    "inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs transition",
                                    empty
                                        ? "cursor-default border-transparent text-stone-400"
                                        : off
                                          ? "border-transparent opacity-40"
                                          : "border-stone-200/80 bg-white/75 hover:border-stone-300 dark:border-white/10 dark:bg-white/5",
                                )}
                                onClick={() => {
                                    if (!empty) setHidden((prev) => ({ ...prev, [line.key]: !prev[line.key] }));
                                }}
                            >
                                <span className="size-2 rounded-full" style={{ background: line.color, boxShadow: `0 0 0 3px ${line.color}22` }} />
                                <span className="text-stone-600 dark:text-stone-300">{line.label}</span>
                                {spark ? (
                                    <svg width="52" height="16" viewBox="0 0 52 16" className="opacity-80" aria-hidden>
                                        <path d={spark} fill="none" stroke={line.color} strokeWidth="1.4" strokeDasharray={DASH[line.key]} strokeLinecap="round" />
                                    </svg>
                                ) : null}
                                <span className="tabular-nums text-stone-400">{empty ? t("storageManager.cdnSeriesMissing") : formatTraffic(total)}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="relative min-h-0 flex-1 px-2 pb-2 pt-1">
                <svg viewBox={`0 0 ${width} ${height}`} className="h-full w-full" role="img" preserveAspectRatio="xMidYMid meet">
                    <defs>
                        {mapped.map((line) => (
                            <linearGradient key={`g-${line.key}`} id={`${chartId}-fill-${line.key}`} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={line.color} stopOpacity="0.28" />
                                <stop offset="70%" stopColor={line.color} stopOpacity="0.06" />
                                <stop offset="100%" stopColor={line.color} stopOpacity="0" />
                            </linearGradient>
                        ))}
                        {mapped.map((line) => (
                            <filter key={`glow-${line.key}`} id={`${chartId}-glow-${line.key}`} x="-20%" y="-20%" width="140%" height="140%">
                                <feGaussianBlur stdDeviation="1.8" result="blur" />
                                <feMerge>
                                    <feMergeNode in="blur" />
                                    <feMergeNode in="SourceGraphic" />
                                </feMerge>
                            </filter>
                        ))}
                        <clipPath id={`${chartId}-plot`}>
                            <rect x={pad.left} y={pad.top} width={innerW} height={innerH} rx="18" />
                        </clipPath>
                    </defs>

                    <rect x={pad.left} y={pad.top} width={innerW} height={innerH} rx="18" className="fill-white/55 dark:fill-white/[0.035]" />

                    {yTicks.map((tick) => (
                        <g key={`l-${tick.y}`}>
                            <line
                                x1={pad.left}
                                x2={width - pad.right}
                                y1={tick.y}
                                y2={tick.y}
                                className="stroke-stone-200/90 dark:stroke-white/10"
                                strokeDasharray={tick.y === pad.top + innerH ? undefined : "3 7"}
                            />
                            <text x={pad.left - 12} y={tick.y + 3.5} textAnchor="end" className="fill-stone-400 text-[10px] tabular-nums">
                                {tick.label}
                            </text>
                        </g>
                    ))}

                    {rightTicks.map((tick) => (
                        <text key={`r-${tick.y}`} x={width - pad.right + 12} y={tick.y + 3.5} textAnchor="start" className="fill-stone-400 text-[10px] tabular-nums">
                            {tick.label}
                        </text>
                    ))}

                    <g clipPath={`url(#${chartId}-plot)`}>
                        {mapped.map((line) =>
                            line.key === fillKey ? <path key={`area-${line.key}`} d={line.area} fill={`url(#${chartId}-fill-${line.key})`} /> : null,
                        )}
                        {mapped.map((line, lineIndex) => (
                            <g key={line.key}>
                                <path
                                    d={line.path}
                                    fill="none"
                                    stroke={line.color}
                                    strokeWidth={line.key === "cdn" ? 2.7 : 2.15}
                                    strokeLinejoin="round"
                                    strokeLinecap="round"
                                    strokeDasharray={DASH[line.key]}
                                    filter={`url(#${chartId}-glow-${line.key})`}
                                    className="cdn-line-draw"
                                    style={{ animationDelay: `${lineIndex * 90}ms` }}
                                />
                                {line.peak?.bytes ? (
                                    <g>
                                        <circle cx={line.peak.x} cy={line.peak.y} r="6.2" fill={line.color} fillOpacity="0.14" />
                                        <circle cx={line.peak.x} cy={line.peak.y} r="2.5" fill={line.color} />
                                    </g>
                                ) : null}
                                {hoverIndex != null && line.coords[hoverIndex] ? (
                                    <circle
                                        cx={line.coords[hoverIndex].x}
                                        cy={line.coords[hoverIndex].y}
                                        r="4.8"
                                        fill="white"
                                        stroke={line.color}
                                        strokeWidth="2.2"
                                        className="dark:fill-stone-950"
                                    />
                                ) : null}
                            </g>
                        ))}
                    </g>

                    {hoverX != null ? (
                        <g>
                            <rect
                                x={hoverX - Math.max(innerW / Math.max(timeline.length, 1), 8) / 2}
                                y={pad.top}
                                width={Math.max(innerW / Math.max(timeline.length, 1), 8)}
                                height={innerH}
                                className="fill-indigo-400/10 dark:fill-indigo-300/10"
                            />
                            <line
                                x1={hoverX}
                                x2={hoverX}
                                y1={pad.top}
                                y2={pad.top + innerH}
                                className="stroke-stone-400/80 dark:stroke-stone-300/50"
                            />
                        </g>
                    ) : null}

                    {xLabels.map((label) => {
                        const index = timeline.indexOf(label.time);
                        if (index < 0) return null;
                        const x = pad.left + (timeline.length <= 1 ? innerW / 2 : (index / (timeline.length - 1)) * innerW);
                        return (
                            <text key={label.time} x={x} y={height - 16} textAnchor="middle" className="fill-stone-400 text-[10px]">
                                {label.text}
                            </text>
                        );
                    })}

                    {timeline.map((time, index) => {
                        const x = pad.left + (timeline.length <= 1 ? innerW / 2 : (index / (timeline.length - 1)) * innerW);
                        const slot = Math.max(innerW / Math.max(timeline.length, 1), 8);
                        return (
                            <rect
                                key={`hit-${time}`}
                                x={x - slot / 2}
                                y={pad.top}
                                width={slot}
                                height={innerH}
                                className="fill-transparent"
                                onMouseEnter={() => setHoverIndex(index)}
                                onMouseLeave={() => setHoverIndex(null)}
                            />
                        );
                    })}
                </svg>

                {hoverIndex != null && timeline[hoverIndex] ? (
                    <div
                        className="pointer-events-none absolute top-5 min-w-[196px] rounded-2xl border border-white/70 bg-white/92 px-3 py-2.5 text-xs shadow-[0_18px_44px_-22px_rgba(15,23,42,0.55)] backdrop-blur-md dark:border-white/10 dark:bg-stone-950/92"
                        style={{ left: `${tooltipLeft}%` }}
                    >
                        <div className="mb-2 font-medium tracking-wide text-stone-800 dark:text-stone-100">{timeline[hoverIndex]}</div>
                        <div className="space-y-1.5">
                            {lines.map((line) => {
                                const point = line.points.find((item) => item.time === timeline[hoverIndex]);
                                return (
                                    <div key={line.key} className="flex items-center justify-between gap-4">
                                        <span className="inline-flex items-center gap-1.5 text-stone-500 dark:text-stone-400">
                                            <span className="size-2 rounded-full" style={{ background: line.color }} />
                                            {line.label}
                                        </span>
                                        <span className="font-medium tabular-nums text-stone-800 dark:text-stone-100">
                                            {line.points.length ? formatTraffic(point?.bytes || 0) : "—"}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                ) : null}
            </div>

            <style>{`
                .cdn-line-draw {
                    opacity: 0;
                    animation: cdn-fade 720ms cubic-bezier(.16,.84,.32,1) forwards;
                }
                @keyframes cdn-fade {
                    to { opacity: 1; }
                }
            `}</style>
        </div>
    );
}

function pickXLabels(timeline: string[]) {
    if (timeline.length <= 8) {
        return timeline.map((time) => ({ time, text: shortenLabel(time) }));
    }
    const step = Math.ceil(timeline.length / 7);
    return timeline
        .filter((_, index) => index % step === 0 || index === timeline.length - 1)
        .map((time) => ({ time, text: shortenLabel(time) }));
}

function shortenLabel(time: string) {
    if (/^\d{4}-\d{2}$/.test(time)) return time;
    if (time.includes(" ")) {
        const [day, clock] = time.split(" ");
        return `${day.slice(5)} ${clock}`;
    }
    return time.length >= 10 ? time.slice(5) : time;
}

export function formatCdnTraffic(bytes: number) {
    return formatTraffic(bytes);
}

export function formatBandwidth(bps?: number) {
    if (!bps || !Number.isFinite(bps) || bps <= 0) return "0 Mbps";
    const mbps = bps / 1_000_000;
    if (mbps >= 100) return `${mbps.toFixed(0)} Mbps`;
    if (mbps >= 10) return `${mbps.toFixed(1)} Mbps`;
    if (mbps >= 1) return `${mbps.toFixed(2)} Mbps`;
    const kbps = bps / 1000;
    return kbps >= 1 ? `${kbps.toFixed(1)} Kbps` : `${bps.toFixed(0)} bps`;
}
