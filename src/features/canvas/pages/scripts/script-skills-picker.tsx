import { useMemo, useState } from "react";
import { Button, Checkbox, Input, Spin } from "antd";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { BuiltinSkill } from "@canvas/lib/agent/builtin-skills";
import { skillCardBlurb, skillSearchText } from "@canvas/lib/agent/skill-display";

type ScriptSkillsPickerProps = {
    skills: BuiltinSkill[];
    loading?: boolean;
    selectedNames: string[];
    disabled?: boolean;
    onChange: (names: string[]) => void;
};

export function ScriptSkillsPicker({ skills, loading, selectedNames, disabled, onChange }: ScriptSkillsPickerProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState("");

    const filtered = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        if (!keyword) return skills;
        return skills.filter((skill) =>
            skillSearchText(
                skill,
                [
                    t(`skillsLibrary.titles.${skill.name}`, { defaultValue: "" }),
                    t(`skillsLibrary.summaries.${skill.name}`, { defaultValue: "" }),
                ]
                    .filter(Boolean)
                    .join(" "),
            ).includes(keyword),
        );
    }, [query, skills]);

    return (
        <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-stone-500">{t("scriptsLibrary.aiSkills")}</div>
                <Button
                    type="link"
                    size="small"
                    className="!px-0"
                    disabled={disabled || !skills.length}
                    onClick={() => onChange(selectedNames.length ? [] : skills.map((skill) => skill.name))}
                >
                    {selectedNames.length ? t("scriptsLibrary.aiSkillsClear") : t("scriptsLibrary.aiSkillsAll")}
                </Button>
            </div>
            <Input
                allowClear
                size="small"
                prefix={<Search className="size-3.5 text-stone-400" />}
                value={query}
                placeholder={t("scriptsLibrary.aiSkillsSearch")}
                disabled={disabled}
                onChange={(event) => setQuery(event.target.value)}
            />
            {loading && !skills.length ? (
                <div className="flex justify-center py-6">
                    <Spin />
                </div>
            ) : skills.length ? (
                <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-stone-200 p-2 dark:border-stone-700">
                    {filtered.length ? (
                        filtered.map((skill) => (
                            <label
                                key={skill.name}
                                className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-stone-50 dark:hover:bg-stone-800/50"
                            >
                                <Checkbox
                                    checked={selectedNames.includes(skill.name)}
                                    disabled={disabled}
                                    onChange={(event) => {
                                        onChange(
                                            event.target.checked
                                                ? [...selectedNames, skill.name]
                                                : selectedNames.filter((name) => name !== skill.name),
                                        );
                                    }}
                                />
                                <span className="min-w-0">
                                    <span className="block truncate text-sm font-medium">
                                        {t(`skillsLibrary.titles.${skill.name}`, { defaultValue: skill.name })}
                                    </span>
                                    <span className="block truncate text-xs text-stone-500">
                                        @{skill.name} · {skillCardBlurb(
                                            skill.description,
                                            t(`skillsLibrary.summaries.${skill.name}`, { defaultValue: "" }),
                                            t("skillsLibrary.noDescription"),
                                        )}
                                    </span>
                                </span>
                            </label>
                        ))
                    ) : (
                        <p className="px-2 py-4 text-center text-xs text-stone-500">{t("scriptsLibrary.aiSkillsNoMatch")}</p>
                    )}
                </div>
            ) : (
                <p className="text-xs text-stone-500">{t("scriptsLibrary.aiSkillsEmpty")}</p>
            )}
        </div>
    );
}
