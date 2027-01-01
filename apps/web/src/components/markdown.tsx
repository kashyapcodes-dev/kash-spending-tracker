import type { ReactNode } from "react";

/**
 * Model output as safe Markdown: a small subset (paragraphs, bullet and numbered lists, bold,
 * inline code) built from React elements. Nothing is injected as HTML, links and images are shown
 * as plain text, so a reply can never load a remote image or run markup.
 */
function inline(text: string, key: string): ReactNode[] {
  // Images and links become their text; the URL is never fetched or made clickable.
  const flat = text
    .replace(/!\[([^\]]*)\]\(([^)]*)\)/g, "$1 ($2)")
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, "$1 ($2)");
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let n = 0;
  for (const m of flat.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push(flat.slice(last, at));
    const tok = m[0];
    out.push(
      tok.startsWith("**") ? (
        <strong key={`${key}-${n++}`}>{tok.slice(2, -2)}</strong>
      ) : (
        <code key={`${key}-${n++}`} className="rounded bg-muted px-1">
          {tok.slice(1, -1)}
        </code>
      ),
    );
    last = at + tok.length;
  }
  if (last < flat.length) out.push(flat.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(
      <Tag
        key={`l${blocks.length}`}
        className={`ml-5 ${list.ordered ? "list-decimal" : "list-disc"}`}
      >
        {list.items.map((it, i) => (
          <li key={i}>{inline(it, `li${blocks.length}-${i}`)}</li>
        ))}
      </Tag>,
    );
    list = null;
  };
  for (const line of text.split("\n")) {
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || num) {
      const ordered = Boolean(num);
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? num)![1] ?? "");
    } else {
      flush();
      if (line.trim())
        blocks.push(
          <p key={`p${blocks.length}`}>{inline(line, `p${blocks.length}`)}</p>,
        );
    }
  }
  flush();
  return <div className="flex flex-col gap-2 text-sm">{blocks}</div>;
}
