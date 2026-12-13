// The extension's narrative conventions, for showing a deck in the studio and on the A4 sheet
// (apps/vennmeet/src/content/narrative.ts): text in double quotes is what the teacher says aloud; what follows →
// is the answer key; a line starting "CHANGE TO SLIDE" is a cue. Only for display: text goes on the page as text.

export interface Piece {
  text: string;
  kind: "plain" | "say" | "answer" | "cue";
}

export function pieces(text: string): Piece[] {
  if (/^\s*change to slide\b/i.test(text)) return [{ text, kind: "cue" }];
  const arrow = text.indexOf("→");
  const head = arrow >= 0 ? text.slice(0, arrow) : text;
  const out: Piece[] = [];
  const re = /"[^"]*"|“[^”]*”/g;
  let last = 0;
  for (const m of head.matchAll(re)) {
    if (m.index! > last) out.push({ text: head.slice(last, m.index), kind: "plain" });
    out.push({ text: m[0], kind: "say" });
    last = m.index! + m[0].length;
  }
  if (last < head.length) out.push({ text: head.slice(last), kind: "plain" });
  if (arrow >= 0) out.push({ text: text.slice(arrow), kind: "answer" });
  return out;
}

/** The pieces as nodes: <b class="say">, <span class="answer">, <span class="cue">. */
export function narrativeNodes(text: string): Node[] {
  return pieces(text).map((p) => {
    if (p.kind === "plain") return document.createTextNode(p.text);
    const e = document.createElement(p.kind === "say" ? "b" : "span");
    e.className = p.kind;
    e.textContent = p.text;
    return e;
  });
}
