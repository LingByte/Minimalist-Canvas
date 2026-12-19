import { useEffect } from "react";
import { Select, Tag } from "antd";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { SKILL_SLOTS } from "@canvas/lib/skill-slots/types";
import { useBuiltinSkillStore } from "@canvas/stores/use-builtin-skill-store";
import { useSkillSlotStore } from "@canvas/stores/use-skill-slot-store";
import { useConfigStore } from "@canvas/stores/use-config-store";

export function ConfigSkillBindings() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const bindings = useSkillSlotStore((state) => state.bindings);
    const setBinding = useSkillSlotStore((state) => state.setBinding);
    const loadSkills = useBuiltinSkillStore((state) => state.load);
    const skills = useBuiltinSkillStore((state) => state.skills);
    const hiddenNames = useBuiltinSkillStore((state) => state.hiddenNames);
    const loading = useBuiltinSkillStore((state) => state.loading);
    const setConfigDialogOpen = useConfigStore((state) => state.setConfigDialogOpen);

    useEffect(() => {
        void loadSkills();
    }, [loadSkills]);

    const hidden = new Set(hiddenNames);
    const options = skills
        .filter((skill) => !hidden.has(skill.name))
        .map((skill) => ({
            value: skill.name,
            label: `${t(`skillsLibrary.titles.${skill.name}`, { defaultValue: skill.name })} — ${skill.name}`,
        }));

    return (
        <div className="space-y-4">
            <div>
                <div className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t("config.skillBindings.title")}</div>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-stone-500">{t("config.skillBindings.description")}</p>
                <button
                    type="button"
                    className="mt-2 text-xs text-stone-500 underline-offset-2 hover:text-stone-800 hover:underline dark:hover:text-stone-200"
                    onClick={() => {
                        setConfigDialogOpen(false);
                        navigate("/skills");
                    }}
                >
                    {t("config.skillBindings.manageSkillsHint")}
                </button>
            </div>

            <div className="overflow-hidden rounded-xl border border-stone-200 dark:border-stone-800">
                <table className="w-full text-left text-sm">
                    <thead className="bg-stone-50 text-xs text-stone-500 dark:bg-stone-900/80">
                        <tr>
                            <th className="px-4 py-2.5 font-medium">{t("config.skillBindings.step")}</th>
                            <th className="px-4 py-2.5 font-medium">{t("config.skillBindings.skill")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {SKILL_SLOTS.map((item) => {
                            const value = bindings[item.slot] || undefined;
                            const missing = Boolean(value && !skills.some((skill) => skill.name === value));
                            return (
                                <tr key={item.slot} className="border-t border-stone-200 dark:border-stone-800">
                                    <td className="px-4 py-3 align-middle">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-medium text-stone-900 dark:text-stone-100">
                                                {t(item.labelKey)}
                                            </span>
                                            {!item.active ? (
                                                <Tag className="!m-0">{t("config.skillBindings.comingSoon")}</Tag>
                                            ) : null}
                                        </div>
                                        <div className="mt-0.5 font-mono text-[11px] text-stone-400">{item.slot}</div>
                                    </td>
                                    <td className="px-4 py-3 align-middle">
                                        <Select
                                            allowClear
                                            showSearch
                                            loading={loading}
                                            className="w-full max-w-md"
                                            placeholder={t("config.skillBindings.notBound")}
                                            value={value}
                                            optionFilterProp="label"
                                            options={
                                                missing && value
                                                    ? [{ value, label: `${value} (${t("config.skillBindings.missing")})` }, ...options]
                                                    : options
                                            }
                                            onChange={(next) => setBinding(item.slot, next ?? null)}
                                        />
                                        {missing ? (
                                            <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                                                {t("config.skillBindings.missingHint")}
                                            </div>
                                        ) : null}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
