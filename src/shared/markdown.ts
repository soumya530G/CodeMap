/** Markdown download of one or more pages: a heading per page, then exactly what was typed. (Notes are drawn on the page by `viewer/src/mdpreview.ts`.) */
export function notesToMarkdown(pages: { title: string; text: string }[]): string {
  return pages.length === 1
    ? pages[0].text.replace(/\s*$/, '\n')
    : pages.map((p) => `# ${p.title}\n${p.text.trim() ? `\n${p.text.replace(/\s*$/, '')}\n` : ''}`).join('\n---\n\n');
}
