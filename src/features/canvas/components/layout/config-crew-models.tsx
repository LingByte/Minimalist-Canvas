import { Select } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";

import { CREW_GROUPS, CREW_ROSTER } from "@canvas/lib/creative-harness/crew/roles";
import {
    createTauriHarnessFileStore,
    loadCrewModelMapFromFiles,
    loadCrewModelMapLocal,
    persistCrewModelMap,
    saveCrewModelMapLocal,
    type CrewModelMap,
} from "@canvas/lib/creative-harness";
import { isTauri } from "@canvas/services/fs-store";
import { modelOptionName, selectableModelsByCapability, useEffectiveConfig } from "@canvas/stores/use-config-store";

export function ConfigCrewModels() {
    const { t, i18n } = useTranslation();
    const zh = i18n.language.toLowerCase().startsWith("zh");
    const { id: projectId = "default" } = useParams();
    const config = useEffectiveConfig();
    const [map, setMap] = useState<CrewModelMap>(() => loadCrewModelMapLocal(projectId));

    useEffect(() => {
        setMap(loadCrewModelMapLocal(projectId));
        if (!isTauri()) return;
        void (async () => {
            const disk = await loadCrewModelMapFromFiles(createTauriHarnessFileStore(projectId));
            if (Object.keys(disk).length) {
                setMap(disk);
                saveCrewModelMapLocal(projectId, disk);
            }
        })();
    }, [projectId]);

    const modelOptions = useMemo(
        () =>
            selectableModelsByCapability(config, "text").map((value) => ({
                value,
                label: modelOptionName(value),
            })),
        [config],
    );

    const persist = (next: CrewModelMap) => {
        setMap(next);
        saveCrewModelMapLocal(projectId, next);
        if (isTauri()) void persistCrewModelMap(createTauriHarnessFileStore(projectId), next);
    };

    return (
        <div className="space-y-4">
            <div>
                <div className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t("config.creative.title")}</div>
                <p className="mt-1 text-xs leading-relaxed text-stone-500">{t("config.creative.description")}</p>
            </div>
            {CREW_GROUPS.map((group) => (
                <div key={group.id}>
                    <div className="mb-2 text-xs font-medium uppercase tracking-[0.04em] text-stone-500">
                        {zh ? group.titleZh : group.titleEn}
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                        {group.roleIds.map((roleId) => {
                            const role = CREW_ROSTER.find((item) => item.id === roleId);
                            if (!role) return null;
                            return (
                                <label key={role.id} className="flex items-center gap-2 text-xs text-stone-600 dark:text-stone-400">
                                    <span className="w-24 shrink-0 truncate">{zh ? role.titleZh : role.titleEn}</span>
                                    <Select
                                        allowClear
                                        showSearch
                                        optionFilterProp="label"
                                        className="min-w-0 flex-1"
                                        placeholder={t("config.creative.inherit")}
                                        value={map[role.id] || undefined}
                                        options={modelOptions}
                                        onChange={(value) => persist({ ...map, [role.id]: value || "" })}
                                    />
                                </label>
                            );
                        })}
                    </div>
                </div>
            ))}
        </div>
    );
}
