'use strict';
/* Fun stats shared by both modes: rarest word, longest word, best average word-rareness in a game.
 * Only the personal best of each is kept, not a history, and it's the same record whichever mode you play. */

const FUNSTATS_KEY = 'wordchain.funstats';

// Beyond the common-words frequency list, grade obscurity by how widely-established the word is
// (its ESDB size tier: 0 = recognised everywhere, higher = only in ever-broader word lists), so a
// word that's merely a little outside the top ~26k (like "splint", tier 0) scores as mildly
// uncommon rather than jumping straight to "rare", and a genuinely obscure or untiered word still
// tops out near 100.
const RARITY_LEVELS = ESDB_GB.length;   // tiers 0..RARITY_LEVELS-1, plus "no tier at all" as rarest
const MEDIUM_RANK = BASE_SIZE.medium;    // same cutoff as the game's own "medium" difficulty vocabulary

/** How rare a word is, 0 (everyday) to 100 (obscure). Common words are compressed low (0-20, roughly
 * "medium difficulty or easier"), then the rest of the frequency list stretches out on a curve that
 * climbs faster near the rare end, before the beyond-the-list tier scale takes over above 80. */
function rareness(word) {
  const f = familiarity(word);
  if (f !== Infinity && f < RANK.size) {
    if (f < MEDIUM_RANK) return Math.round(20 * f / MEDIUM_RANK);
    const t = (f - MEDIUM_RANK) / (RANK.size - MEDIUM_RANK);
    return Math.round(20 + 60 * t * t);
  }
  const tier = TIER.has(word) ? TIER.get(word) : RARITY_LEVELS;   // untiered words are the rarest of all
  return Math.min(100, Math.round(80 + 20 * (tier + 1) / (RARITY_LEVELS + 1)));
}

// A word the computer wouldn't even consider on Hard - already a generous vocabulary - is rare enough to celebrate.
function isWowWorthy(word) { return !VOCAB.hard.has(word); }

function emptyFunStats() { return { rarestWord: null, longestWord: null, bestAvgRareness: null }; }
let funStats = emptyFunStats();

function loadFunStats() {
  try {
    const saved = JSON.parse(localStorage.getItem(FUNSTATS_KEY));
    if (saved) funStats = { ...emptyFunStats(), ...saved };
  } catch (e) { /* start fresh */ }
}
function saveFunStats() {
  try { localStorage.setItem(FUNSTATS_KEY, JSON.stringify(funStats)); } catch (e) { /* private mode: not saved */ }
}

function resetFunStats() {
  funStats = emptyFunStats();
  saveFunStats();
}

const MIN_RAREST_WORD_LENGTH = 5;   // a short word can score as "rare" just for being an odd letter combo, not a find

/** Call once for each word the player plays (not the starter, not the computer's words). */
function noteWordPlayed(word) {
  const r = rareness(word);
  let changed = false;
  if (word.length >= MIN_RAREST_WORD_LENGTH && (!funStats.rarestWord || r > funStats.rarestWord.rareness)) {
    funStats.rarestWord = { word, rareness: r };
    changed = true;
  }
  if (!funStats.longestWord || word.length > funStats.longestWord.length) { funStats.longestWord = { word, length: word.length }; changed = true; }
  if (changed) saveFunStats();
  return r;
}

/** Call once per finished game with the average rareness of the player's own words that round. */
function noteGameAvgRareness(avg) {
  if (funStats.bestAvgRareness === null || avg > funStats.bestAvgRareness) {
    funStats.bestAvgRareness = avg;
    saveFunStats();
    return true;
  }
  return false;
}

function funStatsLines() {
  const lines = [];
  if (funStats.rarestWord) lines.push(`Rarest word: "${funStats.rarestWord.word}" (${funStats.rarestWord.rareness}/100)`);
  if (funStats.longestWord) lines.push(`Longest word: "${funStats.longestWord.word}" (${funStats.longestWord.length} letters)`);
  if (funStats.bestAvgRareness !== null) lines.push(`Best average rareness in a game: ${funStats.bestAvgRareness}/100`);
  return lines;
}

/** A brief "WOW!" badge next to the board, for a rare word. */
function wowReaction(word, score) {
  const el = document.getElementById('wow');
  if (!el) return;
  el.textContent = `🤯 Rare word! "${word}" (${score}/100)`;
  el.classList.remove('show');
  void el.offsetWidth;          // restart the animation if it's already showing
  el.classList.add('show');
  clearTimeout(wowReaction.timer);
  wowReaction.timer = setTimeout(() => el.classList.remove('show'), 1800);
}

loadFunStats();
