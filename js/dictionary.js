'use strict';
/*
 * Dictionary and computer vocabularies.
 *
 * Inputs (loaded from data/*.js):
 *   ESDB_GB / ESDB_US_ONLY  English Speller Database word lists (what counts as a real word)
 *   COMMON_TEXT             the most frequent words, most frequent first (Kaggle unigram_freq)
 *   PROPER_TEXT             names, places, brands and abbreviations that nobody may play
 *
 * How the two sources are used:
 *   - The dictionary decides which words are VALID (anything you may type).
 *   - Word frequency decides how EASY a word is (which level the computer may use it at).
 *   - The computer only plays British spellings; American-only spellings are valid for you to type.
 *
 * Outputs: ALL, BRITISH, TIER, BANNED, COMMON, COMMON_SET, RANK, VOCAB, LEVELS, BRIT_TWIN
 */

const BANNED = new Set(PROPER_TEXT.split(' '));

// ESDB size tiers: ESDB_GB[i] holds the words that first appear at size [35,50,60,70,80,85][i].
// A lower tier means a more established word.
const TIER = new Map();                                  // British word -> tier index 0..5
ESDB_GB.forEach((text, i) => text.split(' ').forEach(w => { if (!BANNED.has(w)) TIER.set(w, i); }));
const BRITISH = new Set(TIER.keys());
const ALL = new Set(BRITISH);                            // everything the player may type
ESDB_US_ONLY.split(' ').forEach(w => { if (!BANNED.has(w)) ALL.add(w); });

// Frequent words that are real words, most frequent first (names and web junk drop out here).
const COMMON = COMMON_TEXT.split(' ').filter(w => ALL.has(w));
const COMMON_SET = new Set(COMMON);
const RANK = new Map(COMMON.map((w, i) => [w, i]));      // lower = more common

// ---------- Computer difficulty levels ----------
const LEVELS = [
  { id: 'easy',   name: 'Easy' },
  { id: 'medium', name: 'Medium' },
  { id: 'hard',   name: 'Hard' },
  { id: 'expert', name: 'Impossible' },
];
const levelName = id => LEVELS.find(l => l.id === id).name;

// ---------- Starting words ----------
// Neither mode picks these to open a game (a player choosing their own opener still can).

// Words that are frequent online but make poor starting words.
const NOT_STARTERS = new Set(
  ('jan feb mar apr jun jul aug sep oct nov dec mon tue wed thu fri sat sun com org inc est tel int ' +
   'vol min mac las san tom lee sex ass non per ads mrs lol').split(' '));

// Real words that make poor openers at every level: crude words, names, foreign words, Greek letters, abbreviations.
const ODD_STARTERS = new Set(
  ('mas ted cor pas sol dis kay ana sic dee hoc rem rex ben joe sim chi phi tit cum bot huh goo sis nil tor ole eff ' +
   'heh tau tao quo lex roc pow poe moi ish taj raj jin yin aha ooh nee dag dun mot hob ait aga rho doh fro koi wiz ' +
   'qua nix vim yum lux yep hep sax tho ifs fab').split(' '));

// ---------- Word forms ----------

/** Plural / -ed / -ing forms of a word (may include non-words; callers check ALL). */
function inflections(w) {
  const out = [w + 's'];
  if (/(s|x|z|ch|sh)$/.test(w)) out.push(w + 'es');
  if (/[^aeiou]y$/.test(w)) out.push(w.slice(0, -1) + 'ies');
  if (w.endsWith('e')) out.push(w + 'd', w.slice(0, -1) + 'ing');
  else out.push(w + 'ed', w + 'ing');
  if (/[^aeiou][aeiou][^aeiouwxy]$/.test(w) && w.length <= 5) {
    out.push(w + w.at(-1) + 'ed', w + w.at(-1) + 'ing');            // stop -> stopped
  }
  return out;
}

// British spellings of words that the (mostly American) frequency list ranks under their US spelling.
const BRIT_PAIRS = Object.fromEntries(
  ('gray:grey tire:tyre plow:plough aluminum:aluminium pajamas:pyjamas curb:kerb skeptic:sceptic ' +
   'mold:mould molds:moulds catalog:catalogue dialog:dialogue analog:analogue cozy:cosy donut:doughnut ' +
   'sulfur:sulphur maneuver:manoeuvre pediatric:paediatric fetus:foetus check:cheque checks:cheques')
    .split(' ').map(p => p.split(':')));
const T_PAST_VERBS = new Set(['learn', 'spell', 'dream', 'burn', 'smell', 'spoil', 'spill', 'leap', 'kneel', 'lean', 'dwell']);
const OUR_STEMS = 'col|favor|hon|lab|neighb|hum|harb|flav|vap|od|rum|tum|arm|behavi|savi|val|splend|parl|endeav|arb|cand|rig|vig|ferv|glam|clam|ten|fav';
const RE_OUR = new RegExp(`(${OUR_STEMS})or(s|ed|ing|ite|able|ful)?$`);
const RE_RE = /(center|meter|theater|fiber|liter|caliber|saber|somber|luster)(s)?$/;
const RE_ENCE = /(defense|offense|license|pretense)(s)?$/;
const RE_DOUBLE_L = /(trav|cancel|model|label|level|marvel|counsel|fuel|jewel|signal|total|equal|channel|tunnel|quarrel|panel|rival|duel|dial)(ed|ing|er|ers)$/;

/** British spellings of an American word: color -> colour, center -> centre, learned -> learnt ... */
function britishVariants(w) {
  const out = new Set();
  if (BRIT_PAIRS[w]) out.add(BRIT_PAIRS[w]);
  if (w.length >= 4) {
    if (RE_OUR.test(w)) out.add(w.replace(/or(s|ed|ing|ite|able|ful)?$/, 'our$1'));
    if (w.length >= 7 && /iz(e|es|ed|ing|ation|ations)$/.test(w)) out.add(w.replace(/iz(e|es|ed|ing|ation|ations)$/, 'is$1'));
    if (RE_RE.test(w)) out.add(w.replace(/er(s)?$/, 're$1'));
    if (RE_ENCE.test(w)) out.add(w.replace(/ense(s)?$/, 'ence$1'));
    if (RE_DOUBLE_L.test(w)) out.add(w.replace(/l(ed|ing|er|ers)$/, 'll$1'));
    if (w.endsWith('ed')) {
      const base = w.slice(0, -2);
      if (T_PAST_VERBS.has(base)) out.add(base + 't');
      if (base.endsWith('ll') && T_PAST_VERBS.has(base.slice(0, -1))) out.add(base.slice(0, -1) + 't');
    }
  }
  return [...out].filter(v => v !== w && BRITISH.has(v));
}

// British variant -> its American twin (a British word ranks like its twin).
const BRIT_TWIN = new Map();
for (const w of COMMON) for (const v of britishVariants(w)) if (!BRIT_TWIN.has(v)) BRIT_TWIN.set(v, w);

// ---------- Vocabularies ----------
// Easy / Medium / Hard take bigger slices of the frequency list (only words the computer may play, i.e. British
// spellings); each also gets British spellings of American-ranked words and plural / -ed / -ing forms
// (so "stool" in a vocabulary also allows "stools"). Hard also adds every very established ESDB word
// (tier 0) that the frequency list misses, such as "spoilt". Impossible is every British word up to ESDB size 70;
// the sizes above that (80, 85) are mostly junk the computer should not play, though you may still type them.
const BASE_SIZE = { easy: 6000, medium: 10000, hard: Infinity };
const VOCAB = {};
for (const id of ['easy', 'medium', 'hard']) {
  const set = new Set(COMMON.slice(0, BASE_SIZE[id]).filter(w => BRITISH.has(w)));
  if (id === 'hard') for (const [w, tier] of TIER) if (tier === 0) set.add(w);
  for (const w of COMMON.slice(0, BASE_SIZE[id])) for (const v of britishVariants(w)) set.add(v);
  for (const w of [...set]) for (const f of inflections(w)) if (BRITISH.has(f)) set.add(f);
  VOCAB[id] = set;
}
const MAX_COMPUTER_TIER = 3;                             // ESDB size 70
VOCAB.expert = new Set([...BRITISH].filter(w => TIER.get(w) <= MAX_COMPUTER_TIER));
