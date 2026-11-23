/** Minimal RFC 4180 parser: quoted fields, escaped quotes, CRLF, optional BOM. */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter(r => !(r.length === 1 && r[0]?.trim() === ""));
}

/** Pick the delimiter that splits the first lines into the most (and most consistent) columns. */
export function detectDelimiter(text: string): "," | ";" | "\t" | "|" {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const sample = src
    .split(/\r?\n/)
    .filter(l => l.trim() !== "")
    .slice(0, 5);
  let best: "," | ";" | "\t" | "|" = ",";
  let bestScore = 0;
  for (const d of [",", ";", "\t", "|"] as const) {
    const counts = sample.map(l => parseCsv(l, d)[0]?.length ?? 1);
    const first = counts[0] ?? 1;
    const consistent = counts.every(c => c === first);
    const score = first > 1 ? first * (consistent ? 10 : 1) : 0;
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}
