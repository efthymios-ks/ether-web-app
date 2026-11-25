import DOMPurify from 'dompurify';
import type { Config } from 'dompurify';
import type { HtmlSanitizer, SanitizePolicy } from './htmlSanitizer.js';

// HtmlSanitizer on DOMPurify, the only module that imports it. It loads with the Word view and the Markdown and HTML
// previews, never at start-up.

type FragmentConfig = Config & { readonly RETURN_DOM_FRAGMENT: true };

function toConfig(policy: SanitizePolicy): FragmentConfig {
    return {
        ALLOWED_TAGS: [...policy.allowedTags],
        ALLOWED_ATTR: [...policy.allowedAttributes],
        FORBID_TAGS: [...policy.droppedTags],
        FORBID_ATTR: [...policy.forbiddenAttributes],
        KEEP_CONTENT: true,
        RETURN_DOM_FRAGMENT: true,
    };
}

export const domPurifySanitizer: HtmlSanitizer = Object.freeze({
    sanitize: (html: string, policy: SanitizePolicy) => DOMPurify.sanitize(html, toConfig(policy)),
});
