export function articleIntro(
  article: { readonly subtitle?: string; readonly lead?: string; readonly cleanHtml: string },
  hasSubtitleField = false,
) {
  const subtitle = article.subtitle?.trim();
  const lead = article.lead?.trim();
  const field = hasSubtitleField ? subtitle || lead : undefined;
  const paragraphs: string[] = [];
  const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  for (const text of [subtitle, lead]) {
    if (!text || text === field || paragraphs.includes(text)) continue;
    if (!article.cleanHtml.trimStart().startsWith("<p>" + escape(text) + "</p>")) paragraphs.push(text);
  }
  return {
    field,
    html: paragraphs.map((text) => "<p>" + escape(text) + "</p>").join(""),
    plain: paragraphs.length ? paragraphs.join("\n\n") + "\n\n" : "",
  };
}
