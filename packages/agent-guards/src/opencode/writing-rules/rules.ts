/** The rules for ./index.ts, kept apart from it so the tests in test/ can import them. */

type Rule = {
  pattern: RegExp;
  why: string;
  /** Skip for source files. Set where the word has an ordinary technical meaning in code. */
  proseOnly?: boolean;
  /** Suppress the match when its line also matches this, to keep a narrow rule narrow. */
  unless?: RegExp;
};

/** A conditional reads like manufactured contrast but states a real dependency. */
const CONDITIONAL = /\b(if|when|unless|whenever|because|since|while|where)\b/i;

const RULES: Rule[] = [
  // Editorialising openers. State the thing directly.
  { pattern: /\bit'?s worth noting\b/i, why: 'editorialising opener — state it directly' },
  { pattern: /\bit is worth noting\b/i, why: 'editorialising opener — state it directly' },
  { pattern: /\bit'?s important to (note|understand|remember)\b/i, why: 'editorialising opener' },
  {
    pattern: /^[\s>*-]*(interestingly|notably|importantly|ultimately|in essence)\b/im,
    why: 'editorialising opener',
  },
  { pattern: /\bat its core\b/i, why: "figurative 'core'" },
  { pattern: /\bat the core of\b/i, why: "figurative 'core'" },
  { pattern: /\bat the heart of\b/i, why: "figurative 'heart'" },
  {
    pattern: /\bthe key (thing|insight|point|takeaway|difference|question)\b/i,
    why: "'key' meaning important",
  },
  { pattern: /\bkey (insight|takeaway)\b/i, why: "'key' meaning important" },

  // Rhetorical filler. These modify a claim rather than describe a fact.
  { pattern: /\bgenuine(ly)?\b/i, why: 'rhetorical filler — delete it' },
  { pattern: /\bhonestly\b/i, why: 'rhetorical filler — delete it' },
  { pattern: /\btruly\b/i, why: 'rhetorical filler — delete it' },
  { pattern: /\bfundamentally\b/i, why: 'rhetorical filler — delete it' },
  {
    pattern: /\bessentially\b/i,
    why: 'rhetorical filler — say what it is, or why it only approximates',
  },
  { pattern: /\bactually\b/i, why: 'rhetorical filler — usually deletable' },
  {
    pattern:
      /\b(the|a|an|any|some|no|one)\s+real\s+(problem|issue|question|reason|answer|cost|bug|risk|difference|fix|blocker|concern)\b/i,
    why: "'real' as intensifier",
  },
  {
    // A hyphen chain joined by 'vs' is always coined on the spot. Unfold it with a preposition.
    pattern: /\b[\w]+-vs-[\w]+/i,
    why: 'modifier coined on the spot — unfold it into an ordinary phrase',
  },

  // Figurative vocabulary.
  { pattern: /\bcrux\b/i, why: "figurative — say 'the main problem'" },
  { pattern: /\bdelve\b/i, why: "banned — say 'look at' or 'read'" },
  { pattern: /\bdeep dive\b/i, why: 'banned metaphor' },
  { pattern: /\bdives? into\b/i, why: 'banned metaphor', proseOnly: true },
  { pattern: /\btease apart\b/i, why: 'banned metaphor' },
  { pattern: /\blean(s|ed|ing)? into\b/i, why: 'banned metaphor' },
  { pattern: /\bdouble(s|d)? down\b/i, why: 'banned metaphor' },
  { pattern: /\bload-bearing\b/i, why: 'figurative unless literally structural' },
  { pattern: /\bunderscores?\s+(the|how|that|why|just)\b/i, why: "figurative 'underscore'" },
  {
    pattern: /\bsurfac(e|es|ed|ing)\s+(the|a|an|this|that|any)\b/i,
    why: "'surface' as verb meaning reveal",
  },
  { pattern: /\bspeaks? to\b/i, why: "'speak to' meaning address" },
  { pattern: /\brealm\b/i, why: "figurative 'realm'" },
  { pattern: /\blandscape\b/i, why: "figurative 'landscape'" },
  { pattern: /\bseams?\b/i, why: "figurative 'seam' unless a literal join" },
  { pattern: /\bthe shape of\b/i, why: "figurative 'shape'" },
  {
    pattern: /[\w)]-shaped\b/i,
    why: "figurative 'shape' plus a coined modifier — describe the format instead",
  },
  { pattern: /\bunpack(s|ed|ing)?\s+the\b/i, why: "figurative 'unpack'", proseOnly: true },

  // Violence and drama for ordinary work.
  {
    pattern: /\b(kill|nuke|destroy|crush|hammer)(s|ed|ing)?\s+(the|this|that|it|all|every)\b/i,
    why: 'violence metaphor — use remove, delete, disable, replace',
    proseOnly: true,
  },
  { pattern: /\bwrestl(e|es|ed|ing)\b/i, why: 'violence metaphor' },
  { pattern: /\bbattl(e|es|ed|ing)\b/i, why: 'violence metaphor' },
  { pattern: /\bdance\b/i, why: 'drama metaphor for ordinary work' },

  // Manufactured contrast. State Y directly.
  {
    pattern: /\bnot just\b[^.\n]{0,80}?,\s*(it'?s|but)\b/i,
    why: 'manufactured contrast — state the second half directly',
  },
  { pattern: /\bisn'?t (about|just)\b[^.\n]{0,80}?,\s*it'?s\b/i, why: 'manufactured contrast' },
  {
    pattern: /\b(is|are|was|were)\s*n'?t\b[^.\n]{0,60}?,\s*(it'?s|they'?re|but)\b/i,
    why: 'manufactured contrast — state the second half directly',
    unless: CONDITIONAL,
  },
  {
    pattern: /\bit'?s not\b[^.\n]{0,60}?,\s*it'?s\b/i,
    why: 'manufactured contrast',
    unless: CONDITIONAL,
  },

  // Emoji. Superscripts such as the ² in R² sit outside these ranges and are left alone.
  {
    // U+FE0F sits outside the class as an alternation: it is a combining mark, and
    // inside a character class it lets the pattern match half a grapheme.
    pattern:
      /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]|\u{FE0F}/u,
    why: 'no emoji anywhere unless explicitly asked',
  },
];

/** Paths whose content is generated, vendored, or binary. */
export const SKIP_PATH =
  /node_modules|[/.](lock|min)\.|-lock\.(json|yaml)$|\.(png|jpe?g|gif|svg|ico|pdf|woff2?|zip|tgz)$/i;

/**
 * Files that quote the banned words as data rather than using them: this plugin, its tests,
 * and the rules document itself. Without this, editing the rules is blocked by the rules.
 */
export const SKIP_SELF =
  /(writing-rules(\/[\w.-]+)?|GLOBAL_AGENTS|AGENTS|CLAUDE)[.\w-]*\.(ts|md)$/i;

/** Files where prose is the whole point, so the proseOnly rules apply. */
export const PROSE_PATH = /\.(md|mdx|txt|rst)$/i;

/** Commands that search for text rather than write it. Looking up a banned word is fine. */
export const SEARCH_COMMAND = /^\s*(rg|grep|egrep|fgrep|ag|ack|sift)\b/;

/** Exported for test/writing-rules.test.ts. */
export const findViolations = (text: string, prose: boolean): string[] => {
  const found: string[] = [];
  for (const rule of RULES) {
    if (rule.proseOnly && !prose) continue;
    const match = rule.pattern.exec(text);
    if (!match) continue;
    const at = match.index;
    const line = text.slice(0, at).split('\n').length;
    const lineStart = text.lastIndexOf('\n', at) + 1;
    const lineEnd = text.indexOf('\n', at);
    const lineText = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
    if (rule.unless?.test(lineText)) continue;
    const context = text
      .slice(Math.max(0, at - 40), at + match[0].length + 40)
      .replace(/\s+/g, ' ');
    found.push(`  line ${line}: "${match[0]}" — ${rule.why}\n    …${context.trim()}…`);
  }
  return found;
};
