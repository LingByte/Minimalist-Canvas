import { memo, useMemo } from "react";

import { getFileIcon, getFolderIcon } from "./file-icons";

interface FileIconProps {
    filePath: string;
    isFolder?: boolean;
    isOpen?: boolean;
    className?: string;
}

function getFileName(filePath: string): string {
    const parts = filePath.split(/[/\\]/);
    return parts[parts.length - 1] || "";
}

function getFileIconSvg(filePath: string, isFolder?: boolean, isOpen?: boolean): string {
    const name = getFileName(filePath);
    if (isFolder) return getFolderIcon(name, isOpen);
    const cleanName = name.replace(/:\d+(-\d+)?$/, "");
    const extension = cleanName.includes(".") ? cleanName.split(".").pop() : "";
    return getFileIcon(extension, cleanName);
}

/** File / folder icon (ported from CinyuVerse). SVG is from trusted internal maps only. */
const FileIcon = memo(({ filePath, isFolder, isOpen, className = "file-icon" }: FileIconProps) => {
    const svgContent = useMemo(() => getFileIconSvg(filePath, isFolder, isOpen), [filePath, isFolder, isOpen]);
    return (
        <span
            className={className}
            style={{ display: "inline-flex", width: 16, height: 16, flexShrink: 0, overflow: "hidden" }}
            dangerouslySetInnerHTML={{ __html: svgContent }}
            aria-hidden="true"
        />
    );
});

FileIcon.displayName = "FileIcon";

export default FileIcon;
export { getFileIconSvg, getFileName };
