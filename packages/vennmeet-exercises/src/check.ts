// Is a typed answer right? The lesson pages accepted "'m trying" for "am trying" and didn't care about capitals,
// curly apostrophes or a full stop. Here that is general: both sides are normalised, every contraction is expanded
// (the ambiguous ones, 's and 'd, both ways), and the answer is right if any reading of it matches any reading of an
// accepted answer. Spelling variants (practise / practice) still go in the item's `accept` list.

const APOSTROPHES = /[‘’‚‛ʼ′`´]/g;
const DASHES = /[‐-―−-]/g;
/** Anything that is not a letter, a digit, an apostrophe or a space. */
const PUNCTUATION = /[^\p{L}\p{N}'\s]/gu;
const SUFFIX_ONLY = /^'(m|re|s|ve|ll|d)$/;

/** Lower case, straight apostrophes, no punctuation, single spaces. Contractions are left as they are. */
export function normalizeAnswer(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(APOSTROPHES, "'")
    .replace(DASHES, " ")
    .replace(PUNCTUATION, " ")
    .split(/\s+/)
    .map((t) => {
      // A quotation mark is not an apostrophe: keep it only where it starts a contraction ("'m trying").
      let w = t.replace(/'+$/, "");
      if (w.startsWith("'") && !SUFFIX_ONLY.test(w)) w = w.replace(/^'+/, "");
      return w;
    })
    .filter(Boolean)
    .join(" ");
}

const WHOLE: Record<string, string[]> = {
  "won't": ["will not"],
  "can't": ["can not"],
  cannot: ["can not"],
  "shan't": ["shall not"],
  "let's": ["let us"],
  "'m": ["am"],
  "'re": ["are"],
  "'ve": ["have"],
  "'ll": ["will"],
  "'d": ["would", "had"],
  "'s": ["is", "has"],
};

const ENDINGS: [string, string[]][] = [
  ["n't", ["not"]],
  ["'m", ["am"]],
  ["'re", ["are"]],
  ["'ve", ["have"]],
  ["'ll", ["will"]],
  ["'d", ["would", "had"]],
  ["'s", ["is", "has"]],
];

/** The readings of one word: "she's" -> "she is", "she has". A word without a contraction has one reading. */
function readings(word: string): string[] {
  const whole = WHOLE[word];
  if (whole) return whole;
  for (const [ending, full] of ENDINGS) {
    if (word.length > ending.length && word.endsWith(ending)) {
      const stem = word.slice(0, -ending.length);
      return full.map((f) => `${stem} ${f}`);
    }
  }
  return [word];
}

const MAX_READINGS = 256;

/** Every full reading of a normalised answer (contractions expanded), at most 256. */
export function answerReadings(text: string): Set<string> {
  let out = [""];
  for (const word of normalizeAnswer(text).split(" ").filter(Boolean)) {
    const options = readings(word);
    const next: string[] = [];
    for (const head of out) {
      for (const o of out.length * options.length > MAX_READINGS ? options.slice(0, 1) : options) next.push(head ? `${head} ${o}` : o);
    }
    out = next;
  }
  return new Set(out.filter(Boolean));
}

/** Does `given` say the same as `expected`, allowing contractions, capitals, apostrophes and punctuation? */
export function answersMatch(given: string, expected: string): boolean {
  const a = answerReadings(given);
  if (!a.size) return false;
  for (const r of answerReadings(expected)) if (a.has(r)) return true;
  return false;
}

/** Is `given` right for this item: its answer or any of its accepted answers? */
export function isAccepted(given: string, item: { answer: string; accept?: string[] }): boolean {
  return [item.answer, ...(item.accept ?? [])].some((ok) => answersMatch(given, ok));
}
