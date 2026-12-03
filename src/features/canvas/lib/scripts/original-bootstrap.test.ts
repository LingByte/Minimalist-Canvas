import { beforeEach, describe, expect, it } from "vitest";

import {
    clearOriginalBootstrap,
    peekOriginalBootstrap,
    saveOriginalBootstrap,
    takeOriginalBootstrap,
} from "./original-bootstrap";

describe("original-bootstrap", () => {
    beforeEach(() => {
        clearOriginalBootstrap();
        sessionStorage.clear();
    });

    it("survives repeated takes without clearing (Strict Mode safe)", () => {
        saveOriginalBootstrap({
            plot: "都市逆袭",
            theme: "重生",
            era: "现代",
            audience: "女频",
            identity: "大女主",
            episodeLength: "short",
        });
        expect(takeOriginalBootstrap()?.draft.plot).toBe("都市逆袭");
        expect(peekOriginalBootstrap()?.draft.theme).toBe("重生");
        expect(takeOriginalBootstrap()?.workspace.episodes).toBe(24);
        clearOriginalBootstrap();
        expect(peekOriginalBootstrap()).toBeNull();
    });
});
