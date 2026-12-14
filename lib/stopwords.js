// Words that carry no topic: they are never used to match a page. A query can never match a page ONLY on these.
// Filler: articles, pronouns, prepositions and auxiliaries. Intent verbs: what the user did ("I searched / looked at / read ...").
export const FILLER_WORDS = ["a", "an", "the", "i", "my", "me", "about", "this", "that", "of", "in", "on", "for", "to", "and", "is", "was", "it",
  "were", "be", "been", "am", "are", "did", "do", "does", "you", "we", "our", "your", "with", "from", "at", "by", "or", "what", "which", "who", "where", "when", "how", "please"];
export const INTENT_WORDS = ["searched", "search", "searching", "looked", "look", "looking", "visited", "visit", "opened", "open", "saw", "seen", "read", "reading", "find", "found", "show", "remember", "recall"];
export const FILLER = new Set([...FILLER_WORDS, ...INTENT_WORDS]);
