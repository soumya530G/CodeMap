/**
 * Plain documents CodeMap can show next to the code: Markdown and text files. They are not code (no language, nothing to analyse), but they are
 * part of reading a project, so the code panel and the MCP `read_code` tool open them. Settings files (toml, yaml, json...) are left out on purpose:
 * they are rarely part of the code itself, and they are where secrets tend to live.
 */
export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);
export const isTextDoc = (path: string) => /\.(md|markdown|txt)$/i.test(path);
