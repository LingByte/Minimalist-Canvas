import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { canvasThemes } from "@canvas/lib/canvas-theme";
import { fetchOvernightPending } from "@canvas/lib/creative-harness";
import { useThemeStore } from "@canvas/stores/use-theme-store";
import { isTauri } from "@canvas/services/fs-store";

const ScheduleDaemonHost = lazy(() =>
    import("@canvas/components/agent/schedule-daemon-host").then((m) => ({ default: m.ScheduleDaemonHost })),
);

function projectIdFromPath(pathname: string): string | null {
    const m = pathname.match(/^\/canvas\/([^/]+)/);
    return m?.[1] || null;
}

/**
 * App-level overnight host:
 * - On relaunch, navigates to the pending project so the daemon can resume.
 * - Keeps ScheduleDaemonHost mounted for the overnight project even when the
 *   user browses away from that project's route (soft-stop on route change
 *   no longer drops the env builder permanently).
 */
export function OvernightDaemonRoot() {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const theme = canvasThemes[useThemeStore((s) => s.theme)];
    const routeProjectId = useMemo(() => projectIdFromPath(pathname), [pathname]);
    const [pendingProjectId, setPendingProjectId] = useState<string | null>(null);
    const [navigated, setNavigated] = useState(false);

    useEffect(() => {
        if (!isTauri()) return;
        let cancelled = false;
        const refresh = () => {
            void fetchOvernightPending().then((pending) => {
                if (cancelled) return;
                if (!pending?.enabled) {
                    setPendingProjectId(null);
                    return;
                }
                const id = (pending.projectId || "").trim();
                if (!id) {
                    setPendingProjectId(null);
                    return;
                }
                setPendingProjectId(id);
                const openPath = pending.openPath || `/canvas/${id}`;
                const alreadyThere = projectIdFromPath(window.location.pathname) === id;
                if (!alreadyThere && !navigated) {
                    setNavigated(true);
                    navigate(openPath.startsWith("/") ? openPath : `/canvas/${id}`, { replace: false });
                }
            });
        };
        refresh();
        const timer = window.setInterval(refresh, 30_000);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Keep overnight project alive even when browsing elsewhere; else host the open project.
    const hostProjectId = pendingProjectId || routeProjectId;
    if (!hostProjectId) return null;

    return (
        <Suspense fallback={null}>
            <ScheduleDaemonHost projectId={hostProjectId} theme={theme} />
        </Suspense>
    );
}
