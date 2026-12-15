// Descriptions are stored as HTML, so everything is cleaned here before it is saved or shown.
import sanitize from "sanitize-html";

const align = { "text-align": [/^(left|center|right|justify)$/] };

export const cleanHtml = (html) =>
  sanitize(html, {
    allowedTags: ["p", "br", "h1", "h2", "h3", "strong", "em", "u", "s", "code", "pre", "blockquote", "ul", "ol", "li", "a", "hr"],
    allowedAttributes: { a: ["href", "target", "rel"], ol: ["start"], p: ["style"], h1: ["style"], h2: ["style"], h3: ["style"] },
    allowedStyles: { "*": align },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { a: sanitize.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer nofollow" }) },
  }).replace(/^(<p><\/p>)+$/, "");

// Descriptions written before the editor existed are plain text.
export const toHtml = (value = "") =>
  /^<(p|h[1-3]|ul|ol|blockquote|pre|hr)[\s>/]/.test(value)
    ? cleanHtml(value)
    : value.split("\n").filter(Boolean)
        .map((line) => `<p>${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p>`)
        .join("");

export const plainText = (html) =>
  sanitize(html.replace(/<\/(p|h[1-3]|li|pre)>|<br\s*\/?>/g, "$& "), { allowedTags: [], allowedAttributes: {} }).trim();
