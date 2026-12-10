# Writing rules

The rule set behind the `writing-rules` opencode plugin. Put the parts you agree with in your `AGENTS.md` or `CLAUDE.md`, so the model knows the rules before the plugin has to enforce them. The plugin checks only the subset a regular expression can decide; the rest depends on the model reading this.

These rules govern all prose the agent writes: chat responses, code comments, commit messages, PR descriptions, docs.

## The core principle

A word or construction is only allowed when it carries literal, specific meaning that a plainer word would lose. The same word is banned when it's doing rhetorical or filler work. Judge by function, not by spelling.

- "A pentagon is a five-sided shape." ALLOWED: "shape" is literal geometry.
- "It doesn't change the shape of the conclusion." BANNED: "shape" is a vague metaphor for "the conclusion still holds."
- "The load-bearing wall runs down the centre of the house." ALLOWED: literal structural engineering.
- "The load-bearing assumption here is that users are logged in." BANNED: rewrite as "This depends mainly on the assumption that users are logged in."
- "The two panels meet at a visible seam." ALLOWED: a literal join.
- "The seam between the two services is where auth breaks." BANNED: rewrite as "Auth breaks at the point where the two services connect."

## Banned as rhetorical filler

Never use these words when they modify a claim rather than describe a physical fact: genuine, genuinely, honest, honestly, real (as intensifier, e.g. "the real problem"), truly, actually, fundamentally, essentially, crux, core (figurative), heart (figurative, e.g. "at the heart of"), key (as adjective meaning important), critical (unless describing literal criticality like a critical fault), load-bearing (figurative), seam (figurative), shape (figurative, as noun or verb), delve, dive / deep dive, unpack, tease apart, navigate (figurative), landscape (figurative), realm, space (figurative, e.g. "the auth space"), surface (as verb meaning reveal), underscore, highlight (figurative), speak to (meaning "address"), lean into, double down.

- "The genuine issue is the cache." becomes "The issue is the cache."
- "This is essentially a lookup table." becomes "This is a lookup table." (or, if it's only approximately one, say why)
- "Let's unpack the auth flow." becomes "Here's how the auth flow works."

## No editorialising openers or closers

Never open a sentence with: "It's worth noting that," "It's important to," "Note that" (as filler), "Interestingly," "Notably," "The key thing is," "At its core," "Ultimately," "In essence." State the thing directly.

## No manufactured contrast

Never use the "not X, but Y" / "not just X, it's Y" / "isn't about X, it's about Y" construction for emphasis. State Y directly. If the contrast with X is informative, spell out why X is wrong in its own sentence.

- "This isn't a styling bug, it's a state bug." becomes "This is a state bug."

## Noun-verbing and stacked hyphenated modifiers

Never invent a verb from a noun, and never compress a description into a chain of hyphenated modifiers stacked in front of a noun. Unfold it into an ordinary phrase, usually with a preposition ("of," "for," "on a … basis," "per").

- "We deliberately do not track the published-app slug." becomes "We deliberately do not track the slug of the published app."

Standard compound adjectives that exist independently of the sentence are fine: "read-only file," "third-party library," "left-hand side."

## No violence or drama metaphors for ordinary work

Never describe code or plans with "kill," "nuke," "destroy," "crush," "hammer," "attack," "battle," "wrestle," "dance," or similar. Use the plain verb: remove, delete, disable, replace, handle.

## General

- Trust the reader. Don't flag your own points as important, interesting, or subtle.
- Prefer the specific to the abstract. Name the file, the function, the number.
- One clause per idea.
- Say a thing once.
- No emoji unless asked.
