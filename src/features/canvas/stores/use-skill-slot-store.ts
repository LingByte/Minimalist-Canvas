import { create } from "zustand";
import { persist } from "zustand/middleware";

import {
    normalizeSkillSlotBindings,
    type SkillSlotBindings,
    type SkillSlotId,
} from "@canvas/lib/skill-slots/types";

type SkillSlotStore = {
    bindings: SkillSlotBindings;
    setBinding: (slot: SkillSlotId, skillName: string | null) => void;
    clearBinding: (slot: SkillSlotId) => void;
};

export const useSkillSlotStore = create<SkillSlotStore>()(
    persist(
        (set, get) => ({
            bindings: {},
            setBinding: (slot, skillName) => {
                const name = skillName?.trim() || "";
                const next = { ...get().bindings };
                if (!name) delete next[slot];
                else next[slot] = name;
                set({ bindings: next });
            },
            clearBinding: (slot) => {
                const next = { ...get().bindings };
                delete next[slot];
                set({ bindings: next });
            },
        }),
        {
            name: "minimalist-canvas:skill-slot-bindings",
            partialize: (state) => ({ bindings: state.bindings }),
            merge: (persisted, current) => {
                const raw = persisted && typeof persisted === "object" ? (persisted as { bindings?: unknown }).bindings : undefined;
                return {
                    ...current,
                    bindings: normalizeSkillSlotBindings(raw),
                };
            },
        },
    ),
);
