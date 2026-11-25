// What the Markdown preview needs of a Markdown library, so the library can be replaced; markedMarkdownConverter.ts
// is the one in use. Received files are untrusted, and what a converter gives is sanitised before it reaches the
// page.

export interface MarkdownConverter {
    // The text as HTML, GitHub-flavoured: headings, paragraphs, emphasis and strikethrough, lists and task lists,
    // tables, code blocks, links, web addresses as links, and pictures. HTML written in the text passes through as
    // it is, for the sanitiser. A task's box comes as an empty span.document-task-box, which also has the class
    // document-task-done when the task is ticked.
    convertToHtmlAsync(markdown: string): Promise<string>;
}
