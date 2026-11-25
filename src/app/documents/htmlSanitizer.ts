// What the Word view needs of an HTML sanitiser, so the library can be replaced; domPurifySanitizer.ts is the one
// in use. The result is a fragment that is never parsed as HTML again, so nothing in it has run or loaded yet.

export interface SanitizePolicy {
    // The elements kept; any other element gives way to its content, unless it is dropped.
    readonly allowedTags: readonly string[];
    readonly allowedAttributes: readonly string[];
    // Elements that go with everything in them.
    readonly droppedTags: readonly string[];
    // Attributes removed even where an element allows them.
    readonly forbiddenAttributes: readonly string[];
}

export interface HtmlSanitizer {
    sanitize(html: string, policy: SanitizePolicy): DocumentFragment;
}
