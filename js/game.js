'use strict';
/* Game flow and page wiring. */

const $ = id => document.getElementById(id);

// Words that are frequent online but make poor starting words.
const NOT_STARTERS = new Set(
  ('jan feb mar apr jun jul aug sep oct nov dec mon tue wed thu fri sat sun com org inc est tel int ' +
   'vol min mac las san tom lee sex ass non per ads mrs lol').split(' '));

const COMPUTER_DELAY_MS = 700;
const TIMER_STEP_SECONDS = 10;

let current;                       // the word in play
let used;                          // every word played so far
let givenStarter;                  // true if the game opened with a word neither side had to find
let gameOver = false;
// The difficulty the CURRENT round is actually being played at: set each time the computer is about to move
// (or the game opens), and only then. The slider itself can be freely changed at any point - by the player,
// mid-thought, well before they act on it - but a result is always attributed to activeLevel, not to the
// slider's value at the arbitrary later moment the player happens to give up or time out.
let activeLevel;
let computerThinking = false;      // true while it's not the player's turn
let computerTimer = null;          // the computer's pending move, so a new game can cancel it
// The difficulty slider holds an index into LEVELS.
const goesFirst = () => document.querySelector('input[name=first]:checked').value === 'me';
const level = () => LEVELS[+$('level').value].id;
const LEVEL_HINTS = {
  easy:   'Plays everyday words and rarely sets traps.',
  medium: 'Plays common words and sometimes boxes you in.',
  hard:   'A big vocabulary, and it often boxes you in.',
  expert: 'The biggest vocabulary, and it tries to box you in every time.',
};
function showLevel() {
  $('levellabel').textContent = levelName(level());
  $('levelhint').textContent = LEVEL_HINTS[level()];
}
function setLevel(id) {
  $('level').value = LEVELS.findIndex(l => l.id === id);
  showLevel();
}

// ---------- Small UI helpers ----------

function setCurrentWord() {
  const box = $('word');
  const shown = current || '???';                      // three blank tiles while the player is choosing the opening word
  box.replaceChildren(...[...shown].map(letter => {
    const tile = document.createElement('span');
    tile.className = current ? 'tile' : 'tile blank';
    tile.textContent = letter;
    return tile;
  }));
  box.style.setProperty('--n', shown.length);
  box.setAttribute('aria-label', current || 'no word yet');
}
function setStatus(text) { $('turn').textContent = text; }
function setMessage(text) { $('msg').textContent = text; $('msg').classList.remove('prompt'); }

// The input stays read-only rather than disabled while it's not the player's turn: disabling it would blur it,
// and on mobile a blurred-then-refocused field often can't reopen the keyboard, which is what left the cursor
// stranded outside the box after every move.
function setPlayerControls(enabled) {
  $('input').readOnly = !enabled;
  $('go').disabled = !enabled;
  $('giveup').disabled = !enabled;
  if (enabled) $('input').value = '';
}

function addToHistory(word, who) {            // who: 'you' | 'cpu'
  const chip = document.createElement('span');
  chip.className = 'chip ' + who;
  chip.textContent = word;
  $('history').appendChild(chip);
}

function makeButton(label, onClick, secondary = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.className = 'inline-btn' + (secondary ? ' alt' : '');
  b.onclick = onClick;
  return b;
}

/** Show a message in the message line, with its buttons on their own row underneath. */
function askInMessageLine(text, ...buttons) {
  const line = $('msg');
  line.innerHTML = '';
  const label = document.createElement('div');
  label.className = 'msg-text';
  label.textContent = text;
  const actions = document.createElement('div');
  actions.className = 'msg-actions';
  actions.append(...buttons);
  line.append(label, actions);
}

// ---------- Turn timer ----------

let timerId = null;
let levelsBeaten = [];                             // levels the player has already beaten in this game (via "Keep playing")
let turnLimitUsed = 0;                             // the turn limit (seconds) on the player's latest turn

const timeLimitSeconds = () => (+$('timelimit').value || 0) * TIMER_STEP_SECONDS;   // 0 = off
function formatSeconds(n) {
  if (n === 0) return 'No timer';
  if (n < 60) return n + 's';
  return Math.floor(n / 60) + 'm' + (n % 60 ? ' ' + (n % 60) + 's' : '');
}
function showTimeLimit() { $('limitlabel').textContent = formatSeconds(timeLimitSeconds()); }

function stopClock() {
  clearInterval(timerId);
  timerId = null;
  $('clock').textContent = '';
  clearHint();
}

function startClock() {
  stopClock();
  armHint(current, used);
  const seconds = timeLimitSeconds();
  turnLimitUsed = seconds;                          // remembered for the share text (0 = no timer)
  if (!seconds) return;
  const deadline = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    $('clock').textContent = '⏱ ' + left + 's';
    $('clock').style.color = left <= 5 ? 'var(--cpu)' : 'var(--ink)';
    if (left === 0) {
      stopClock();
      // Running out of time with nothing left to play is being trapped, not being slow.
      if (!gameOver && !computerThinking) {
        endGame(false, "Time's up! " + couldHavePlayed(current, used), isStuck(current, used) ? 'trapped' : 'timeout', activeLevel);
      }
    }
  };
  tick();
  timerId = setInterval(tick, 250);
}

// ---------- Game flow ----------

// Starting words: familiar 3-letter words that give the player room to play. Easy opens from the Easy list; the other
// levels open from a list drawn from the Hard dictionary but limited to familiar words (never obscure ones), whatever
// the level, so harder levels don't open with odd words. Worked out once per pool.
const starterPools = {};
const recentStarters = [];
const MIN_STARTER_MOVES = 3;          // enough moves of its own...
const MIN_FOLLOW_UP_MOVES = 5;        // ...or, with only 1-2 moves, enough moves between the words they lead to
const MAX_STARTER_RANK = 8000;        // Medium/Hard/Impossible starters must be at least this familiar (frequency rank)
const NO_REPEAT_GAMES = 15;           // don't reuse a starter within this many games

// Real words that make poor openers at every level: crude words, names, foreign words, Greek letters, abbreviations.
const ODD_STARTERS = new Set(
  ('mas ted cor pas sol dis kay ana sic dee hoc rem rex ben joe sim chi phi tit cum bot huh goo sis nil tor ole eff ' +
   'heh tau tao quo lex roc pow poe moi ish taj raj jin yin aha ooh nee dag dun mot hob ait aga rho doh fro koi wiz ' +
   'qua nix vim yum lux yep hep sax tho ifs fab').split(' '));

function isGoodStarter(word, vocab) {
  if (word.length !== 3 || NOT_STARTERS.has(word)) return false;
  const moves = legalMoves(word, [word], vocab);
  if (moves.length >= MIN_STARTER_MOVES) return true;
  if (!moves.length) return false;
  const followUps = new Set();
  for (const move of moves) for (const next of legalMoves(move, [word, move], vocab)) followUps.add(next);
  return followUps.size >= MIN_FOLLOW_UP_MOVES;
}

function buildStarterPool(levelId) {
  if (levelId === 'easy') return [...VOCAB.easy].filter(word => !ODD_STARTERS.has(word) && isGoodStarter(word, VOCAB.easy));
  return [...VOCAB.hard].filter(word =>
    !ODD_STARTERS.has(word) && commonness(word) <= MAX_STARTER_RANK && isGoodStarter(word, VOCAB.hard));
}

/** The starter pool for a level: 'easy' has its own, every other level shares one. Built once. */
function starterPoolFor(levelId) {
  const key = levelId === 'easy' ? 'easy' : 'other';
  if (!starterPools[key]) starterPools[key] = buildStarterPool(levelId);
  return starterPools[key];
}

function chooseStarter(levelId) {
  const pool = starterPoolFor(levelId);
  const fresh = pool.filter(w => !recentStarters.includes(w));
  const choices = fresh.length ? fresh : pool;
  const word = choices[Math.floor(Math.random() * choices.length)];
  recentStarters.push(word);
  if (recentStarters.length > NO_REPEAT_GAMES) recentStarters.shift();
  return word;
}

// ---------- The daily word ----------
// The first game on a browser each day opens with the same word for everybody, so scores can be compared.
// Each calendar date has its own word, the same every year (see DAILY_WORDS in daily.js). The day number only
// remembers which day the daily word was last offered; shared results are labelled with the date.

const DAILY_KEY = 'wordchain.dailyPlayed';
const DAILY_EPOCH = Date.UTC(2026, 11, 18);
let currentDaily = null;                             // today's date label (e.g. '18 Dec') if this game opened with the daily word
let currentDailyDay = 0;                             // that day's number, so a game started before midnight still counts for its own day

function dailyNumber(date = new Date()) {
  const midnight = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((midnight - DAILY_EPOCH) / 86400000) + 1;
}

const dailyLabel = (date = new Date()) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Position of a date in a leap-year calendar (0 = 1 January ... 59 = 29 February ... 365 = 31 December). */
function dayOfYearIndex(date) {
  return Math.round((Date.UTC(2024, date.getMonth(), date.getDate()) - Date.UTC(2024, 0, 1)) / 86400000);
}

const dailyWord = (date = new Date()) => DAILY_WORDS[dayOfYearIndex(date)];

let dailyPlayedInMemory = 0;                        // also remembered here, in case storage isn't available

function lastDailyPlayed() {
  try { return Math.max(+localStorage.getItem(DAILY_KEY) || 0, dailyPlayedInMemory); } catch (e) { return dailyPlayedInMemory; }
}

function markDailyPlayed(day) {
  dailyPlayedInMemory = Math.max(dailyPlayedInMemory, day);
  try { localStorage.setItem(DAILY_KEY, String(day)); } catch (e) { /* private mode: it will offer the daily word again */ }
  updateFirstOption();
}

/** "Who goes first" only appears once today's daily word has been played; until then the computer opens. */
function updateFirstOption() {
  const unlocked = lastDailyPlayed() === dailyNumber();
  $('firstsetting').hidden = !unlocked;
  if (!unlocked) document.querySelector('input[name=first][value=computer]').checked = true;
}

function newGame(daily = false) {
  updateFirstOption();                                // (the day may have changed since the page loaded)
  const playerOpens = goesFirst();
  currentDaily = daily && !playerOpens ? dailyLabel() : null;
  currentDailyDay = currentDaily ? dailyNumber() : 0;
  current = playerOpens ? '' : currentDaily ? dailyWord() : chooseStarter(level());
  used = playerOpens ? [] : [current];
  givenStarter = !playerOpens;
  activeLevel = level();
  gameOver = false;
  computerThinking = false;
  clearTimeout(computerTimer);                        // or it would play its move in the new game

  $('history').innerHTML = '';
  if (!playerOpens) addToHistory(current, 'cpu');
  $('result').textContent = '';
  $('dailycta').hidden = true;
  $('share').hidden = true;
  setMessage('');
  setCurrentWord();
  stopClock();
  turnLimitUsed = 0;
  levelsBeaten = [];
  $('input').placeholder = playerOpens ? 'any 3-letter word' : 'your word';
  setStatus(playerOpens ? 'You go first: type any 3-letter word to start.'
    : currentDaily ? `Today's word: the same start for everyone. Your move!`
    : 'The computer starts with this word. Your move!');
  setPlayerControls(true);
  $('input').focus();
  if (!playerOpens) startClock();               // the timer only runs once there is a word to answer
}

/** `ending`, only set on a loss, is 'trapped' | 'gaveup' | 'timeout': how the game ended, for the share text. */
// `atLevel` is the difficulty actually in force for this result, captured at the moment it happened - not read
// live from the slider here, since the player (or a "keep playing" step) may since have moved on to another one,
// and a loss can land well after the move that caused it.
function endGame(playerWon, reason, ending = null, atLevel = level(), alsoBeaten = []) {
  if (currentDaily) markDailyPlayed(currentDailyDay);     // ...or if the game ended without a move (time ran out, gave up)
  gameOver = true;
  stopClock();
  setPlayerControls(false);
  setStatus(reason);
  if (!playerWon) sadShake();
  celebrateOrCommiserate(playerWon, ending, atLevel, alsoBeaten);
}

/** Show the result banner, add it to the record, and offer to share it. */
// `alsoBeaten`: lower levels this same word beat too, each credited as its own win.
function celebrateOrCommiserate(playerWon, ending, atLevel = level(), alsoBeaten = []) {
  $('result').textContent = playerWon ? '🎉 You win!' : '🤖 Computer wins!';
  $('result').style.color = playerWon ? 'var(--you)' : 'var(--cpu)';
  $('dailycta').hidden = !currentDaily;
  // The streak only reflects the FIRST result of today's daily game: a later "keep playing" win doesn't add to it.
  if (currentDaily && levelsBeaten.length === 0) updateStreak(playerWon, currentDailyDay, ending, atLevel);
  for (const id of alsoBeaten) recordResult(true, id);
  levelsBeaten.push(...alsoBeaten);
  recordResult(playerWon, atLevel);
  if (playerWon) levelsBeaten.push(atLevel);       // after the streak check above, which wants the first result only
  if (playerWon && atLevel === 'expert') beatImpossible();
  showShare(playerWon, ending, atLevel);
}

// ---------- Easter egg: beating Impossible ----------

const STATS_KEY = 'wordchain.record';
const STREAK_KEY = 'wordchain.streak';
const CONFETTI_COLOURS = ['#e27d62', '#4fae95', '#f2c14e', '#6c8ef5', '#d77fd2'];

// ---------- Daily streak ----------
// Consecutive days the daily game was PLAYED (won or lost, doesn't matter). Only a missed day breaks it.
let streak = loadStreak();

// A history entry is the exact emoji used for that day, matching the share text: a medal or 🏆 for a win,
// 🧱 / 🏳️ / ⏰ for how a loss happened.
function loadStreak() {
  try {
    const saved = JSON.parse(localStorage.getItem(STREAK_KEY) || '{}');
    const history = {};
    if (saved.history && typeof saved.history === 'object') {
      for (const [day, entry] of Object.entries(saved.history)) {
        history[+day] = entry === true ? '🏆' : entry === false ? '🧱' : (entry || '🧱');   // migrate older formats
      }
    }
    return { current: +saved.current || 0, longest: +saved.longest || 0, lastDay: +saved.lastDay || 0, history };
  } catch (e) { return { current: 0, longest: 0, lastDay: 0, history: {} }; }
}

function saveStreak() {
  try { localStorage.setItem(STREAK_KEY, JSON.stringify(streak)); } catch (e) { /* private mode: keep in memory only */ }
}

const LOSS_ICON = { trapped: '🧱', gaveup: '🏳️', timeout: '⏰' };

const WIN_ICON = { easy: '🥉', medium: '🥈', hard: '🥇', expert: '🏆' };

/** The exact icon the share text would use for this result: the level's medal for a win. */
const resultIcon = (won, ending, lvl) => won ? WIN_ICON[lvl] : (LOSS_ICON[ending] || '🧱');

function updateStreak(won, day, ending, lvl) {
  if (streak.lastDay === day) return;              // today's game is already recorded (shouldn't normally happen)
  streak.current = streak.lastDay === day - 1 ? streak.current + 1 : 1;
  streak.longest = Math.max(streak.longest, streak.current);
  streak.lastDay = day;
  streak.history[day] = resultIcon(won, ending, lvl);
  // Keep only what the 7-day pattern could ever need, so the stored history never grows without bound.
  for (const key of Object.keys(streak.history)) if (+key < day - 6) delete streak.history[key];
  saveStreak();
  renderStreak();
}

/** The streak line shown on the page and copied into the record share text, e.g. "✅🧱⬜🏆…  🔥 3 days in a row". */
function streakLine() {
  if (!streak.current) return null;
  const days = n => n === 1 ? '1 day' : `${n} days`;
  const today = dailyNumber();
  // The last 7 calendar days, oldest first: the same icon the share text would use for that result, or a blank
  // square for a day not played.
  const pattern = Array.from({ length: 7 }, (_, i) => {
    const day = today - 6 + i;
    return day in streak.history ? streak.history[day] : '⬜';
  }).join('');
  const streakText = `🔥 ${days(streak.current)} in a row` + (streak.longest > streak.current ? ` (best ${days(streak.longest)})` : '');
  return `${pattern}  ${streakText}`;
}

function renderStreak() {
  const el = $('streak');
  if (!el) return;
  const line = streakLine();
  el.hidden = !line;
  if (line) el.textContent = line;
}

// Wins and losses per level, kept separately for the daily game and for every other game. Held in memory and saved
// to local storage when the browser allows it.
const emptyLevels = () => Object.fromEntries(LEVELS.map(l => [l.id, { w: 0, l: 0 }]));
const emptyRecord = () => ({ daily: emptyLevels(), other: emptyLevels() });
let record = loadRecord();

function readLevels(saved) {
  const levels = emptyLevels();
  for (const id of Object.keys(levels)) {
    levels[id].w = Math.max(0, +(saved && saved[id] && saved[id].w) || 0);
    levels[id].l = Math.max(0, +(saved && saved[id] && saved[id].l) || 0);
  }
  return levels;
}

function loadRecord() {
  try {
    const saved = JSON.parse(localStorage.getItem(STATS_KEY) || '{}');
    if (saved.daily || saved.other) return { daily: readLevels(saved.daily), other: readLevels(saved.other) };
    return { daily: emptyLevels(), other: readLevels(saved) };        // an older record had no daily games
  } catch (e) { return emptyRecord(); }                                // no storage or bad data: start empty
}

function saveRecord() {
  try { localStorage.setItem(STATS_KEY, JSON.stringify(record)); } catch (e) { /* private mode: keep in memory only */ }
}

function recordResult(playerWon, atLevel) {
  record[currentDaily ? 'daily' : 'other'][atLevel][playerWon ? 'w' : 'l']++;
  saveRecord();
  renderRecord();
}

const recordView = () => document.querySelector('input[name=recordview]:checked').value;     // 'daily' | 'all'
/** Every game, the daily word included, per level. */
const allGames = () => Object.fromEntries(LEVELS.map(({ id }) => [id,
  { w: record.daily[id].w + record.other[id].w, l: record.daily[id].l + record.other[id].l }]));
const totalFor = book => Object.values(book).reduce((t, x) => ({ w: t.w + x.w, l: t.l + x.l }), { w: 0, l: 0 });

function renderRecord() {
  const book = recordView() === 'daily' ? record.daily : allGames();
  $('recordrows').replaceChildren(...LEVELS.map(({ id, name }) => {
    const { w, l } = book[id];
    const games = w + l;
    const row = document.createElement('div');
    row.className = 'record-row';
    const label = document.createElement('span');
    label.textContent = name;
    const bar = document.createElement('span');
    bar.className = 'bar';
    const fill = document.createElement('i');
    fill.style.width = games ? Math.round(100 * w / games) + '%' : '0%';
    bar.appendChild(fill);
    const score = document.createElement('span');
    score.className = 'score';
    score.textContent = games ? `${w} won, ${l} lost` : 'no games yet';
    row.append(label, bar, score);
    return row;
  }));
  showTrophy();
  renderFunStats();
}

function renderFunStats() {
  const lines = funStatsLines();
  $('funstats').hidden = !lines.length;
  $('funstats').replaceChildren(...lines.map(text => {
    const div = document.createElement('div');
    div.textContent = text;
    return div;
  }));
}

function resetRecord() {
  if (!window.confirm('Reset your win-loss record for every level?')) return;
  record = emptyRecord();
  saveRecord();
  resetFunStats();
  renderRecord();
}

/** A short summary of the record, e.g. for sending to a friend. Sections with no games are left out. */
function buildRecordShareText() {
  const section = (title, book) => {
    const total = totalFor(book);
    if (!total.w && !total.l) return null;
    const perLevel = LEVELS.filter(({ id }) => book[id].w + book[id].l)
      .map(({ id, name }) => `${name} ${book[id].w}-${book[id].l}`).join(', ');
    return `${title}: ${total.w} won, ${total.l} lost (${perLevel})`;
  };
  // Only the view that's selected on the record panel: its games, not both.
  const daily = recordView() === 'daily';
  const lines = ['Word Chain: my record',
    daily ? (section('Daily word', record.daily) || 'Daily word: no games yet')
          : (section('All games', allGames()) || 'All games: no games yet'),
    streakLine(),
    ...funStatsLines(),
    '', 'Can you beat it? ' + SHARE_URL].filter(line => line !== null);
  return lines.join('\n');
}

function showTrophy() {
  const wins = record.daily.expert.w + record.other.expert.w;
  const badge = $('trophy');
  badge.hidden = !wins;
  badge.textContent = wins > 1 ? `🏆×${wins}` : wins ? '🏆' : '';
  badge.title = wins ? `You have beaten Impossible ${wins === 1 ? 'once' : wins + ' times'}.` : '';
}

// ---------- Sharing the result ----------

const SHARE_URL = 'https://wibolton.github.io/word-chain/';
let lastResult = null;                              // { playerWon, levelName } for the game that just ended

function showShare(playerWon, ending, atLevel = level()) {
  lastResult = {
    playerWon, level: atLevel, levelName: levelName(atLevel), daily: currentDaily, turnLimit: turnLimitUsed, ending,
    // lower levels already beaten earlier in this same game, so a share doesn't pretend it started at the final level
    beaten: [...new Set(levelsBeaten)].filter(id => id !== atLevel).map(levelName),
  };
  $('share').hidden = false;
  updateSharePreview();
}

/**
 * The text that would be shared: the result, game length, and the link.
 * Optionally includes part of, or the entire word chain.
 */
function buildShareTextWith({ includeFirstWord, includeLastWord, includeFullChain }) {
  const chips = [...document.querySelectorAll('#history .chip')];
  const count = chips.length - (givenStarter ? 1 : 0);     // the given starting word wasn't a turn
  const first = includeFirstWord ? used[0].toUpperCase() : '';
  const last = includeLastWord && used.length > 1 ? used[used.length - 1].toUpperCase() : '';
  const withLast = last ? ` with ${last}` : '';
  const { playerWon, levelName: name } = lastResult;
  const limit = lastResult.turnLimit ? ` (${formatSeconds(lastResult.turnLimit)} turns)` : '';
  const words = (count === 1 ? '1 word' : `${count} words`) + limit;
  // After "Keep playing", show the climb as a ladder: Medium ✅ → Impossible ❌
  // A loss gets one more emoji for how it happened, right next to the ❌ (or after "beat me" with no ladder):
  // trapped, gave up, or the clock ran out. The verb stays "beat me" either way.
  const endingEmoji = LOSS_ICON[lastResult.ending];
  const emojiSuffix = endingEmoji ? endingEmoji : '';
  const finalMark = playerWon ? '✅' : '❌' + emojiSuffix;
  const headline = lastResult.beaten.length
    ? `${playerWon ? WIN_ICON[lastResult.level] : '🤖'} `
      + [...lastResult.beaten.map(n => `${n} ✅`), `${name} ${last ? `(${last} ${finalMark})` : finalMark}`].join(' → ')
      + `, ${words}${playerWon ? '!' : ''}`
    : playerWon
      ? `${WIN_ICON[lastResult.level]} I beat ${name} in ${words}${withLast}!`
      : `🤖 ${name} beat me in ${words}${withLast}${endingEmoji ? ' ' + endingEmoji : ''}`;
  const title = lastResult.daily
    ? `Word Chain, daily word (${lastResult.daily}${first && `: ${first}`})`
    : `Word Chain${first && `, starting word ${first}`}`;
  const lines = [title, headline];
  if (includeFullChain) {
    // The word flow ends with the ending emoji too, as if it were the next (unplayable) entry.
    const flow = chips.map(chip => chip.textContent);
    if (!playerWon && endingEmoji) flow.push(endingEmoji);
    lines.push(flow.join(' → '));
  }
  lines.push('', 'Can you beat it? ' + SHARE_URL);
  return lines.join('\n');
}

/** The share text with whichever options are ticked. */
const buildShareText = () => buildShareTextWith({
  includeFirstWord: $('sharefirst').checked,
  includeLastWord: $('sharelast').checked,
  includeFullChain: $('sharewords').checked,
});

function updateSharePreview() {
  if (lastResult) $('sharepreview').textContent = buildShareText();
}

/** Share `text` through the phone's share sheet, or copy it. If neither is allowed, reveal it selected in `fallback`. */
async function sendShare(text, button, idleLabel, fallback) {
  const done = label => { button.textContent = label; setTimeout(() => { button.textContent = idleLabel; }, 2000); };
  try {
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {         // phones: the share sheet
      await navigator.share({ text });
    } else {
      await navigator.clipboard.writeText(text);
      done('Copied!');
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;                                       // they closed the share sheet
    fallback.textContent = text;
    fallback.hidden = false;
    window.getSelection().selectAllChildren(fallback);                              // copying isn't allowed: select it instead
    done('Now copy the text');
  }
}

const shareResult = () => sendShare(buildShareText(), $('sharebtn'), 'Share result', $('sharepreview'));
const shareRecord = () => sendShare(buildRecordShareText(), $('sharerecord'), 'Share record', $('recordsharetext'));

/** A brief, sad shake on the board when a game is lost. Skipped if motion is reduced. */
function sadShake() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const board = document.querySelector('.card.board');
  board.classList.add('sad-shake');
  setTimeout(() => board.classList.remove('sad-shake'), 700);
}

function confetti() {
  const box = document.createElement('div');
  box.className = 'confetti';
  for (let i = 0; i < 70; i++) {
    const piece = document.createElement('i');
    piece.style.left = Math.random() * 100 + '%';
    piece.style.background = CONFETTI_COLOURS[i % CONFETTI_COLOURS.length];
    piece.style.setProperty('--delay', (Math.random() * 0.8).toFixed(2) + 's');
    piece.style.setProperty('--dur', (2.2 + Math.random() * 1.6).toFixed(2) + 's');
    piece.style.setProperty('--drift', Math.round(Math.random() * 160 - 80) + 'px');
    piece.style.setProperty('--spin', Math.round(360 + Math.random() * 720) + 'deg');
    box.appendChild(piece);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4800);
}

function beatImpossible() {
  $('result').textContent = '🏆 You beat Impossible! 🏆';
  setStatus($('turn').textContent + " Nobody was supposed to be able to do that.");
  showTrophy();
  confetti();
}

function playMove(word, who) {
  current = word;
  used.push(word);
  addToHistory(word, who);
  setCurrentWord();
}

function playerPlays(word) {
  if (currentDaily) markDailyPlayed(currentDailyDay);     // the daily word counts as used once the player has moved
  setMessage('');
  stopClock();
  playMove(word, 'you');
  $('input').focus();   // tapping "Play" can blur the box on mobile; take the cursor straight back to it
  const wordRareness = noteWordPlayed(word);
  if (isWowWorthy(word)) wowReaction(word, wordRareness);
  if (!legalMoves(current, used).length) {
    activeLevel = level();
    computerStuck();     // no level can reply, so this is also where beating Impossible gets credited
    return;
  }
  computerTurn();
}

function computerTurn() {
  setStatus('Computer is thinking…');
  computerThinking = true;
  setPlayerControls(false);
  computerTimer = setTimeout(() => {
    activeLevel = level();                            // pinned for this whole round, however long it takes
    const moves = computerMoves(current, used, activeLevel);
    if (!moves.length) { computerStuck(); return; }

    playMove(pickMove(moves, used, activeLevel), 'cpu');
    computerThinking = false;
    setStatus('Your move!');
    setPlayerControls(true);
    $('input').focus();
    startClock();
  }, COMPUTER_DELAY_MS);
}

/**
 * The computer has no move at this level, so the player has won it. Celebrate and offer to share right away, and
 * also offer to carry on against the next level up, whose bigger vocabulary may still have a move. If they don't,
 * the game simply stays as it is until they start a new one.
 */
function computerStuck() {
  const higher = nextLevelWithMoves(current, used, activeLevel);
  // The same word beats every level from this one up to the next that has a reply (all of them, if none does).
  const ids = LEVELS.map(l => l.id);
  const beaten = ids.slice(ids.indexOf(activeLevel), higher ? ids.indexOf(higher) : ids.length);
  const top = beaten[beaten.length - 1];
  const alsoBeaten = beaten.slice(0, -1).filter(id => !levelsBeaten.includes(id));

  let message = `The computer is stuck after "${current}".`;
  if (beaten.length > 1) {
    const names = beaten.map(levelName);
    const list = `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    const skipped = names.slice(1).join(' or ');
    message += higher
      ? ` There's no reply on ${skipped} either, so that's a win on ${list}.`
      : ` No level has a reply, not even Impossible, so that's a win on ${list}.`;
  }

  if (!higher) {
    if (top !== activeLevel) { activeLevel = top; setLevel(top); }
    endGame(true, message, null, top, alsoBeaten);
    return;
  }

  setStatus(message);
  celebrateOrCommiserate(true, null, top, alsoBeaten);      // the game itself carries on
  askInMessageLine('Want more?',
    makeButton(`Keep playing on ${levelName(higher)}`, () => {
      if (gameOver) return;
      setMessage('');
      $('result').textContent = '';
      $('dailycta').hidden = true;
      $('share').hidden = true;
      setLevel(higher);
      computerTurn();
    }));
  $('msg').classList.add('prompt');                   // an invitation, not a warning: neutral colour
}

function submitWord(event) {
  event.preventDefault();
  if (gameOver || computerThinking) return;

  const word = $('input').value.trim().toLowerCase();
  if (!used.length) {                                   // opening word chosen by the player
    const problem = whyBadOpening(word);
    if (problem) { setMessage(problem); return; }
    $('input').placeholder = 'your word';
    playerPlays(word);
    return;
  }
  const problem = whyIllegal(current, word, used);
  if (problem) { setMessage(problem); return; }

  const related = used.find(u => possiblySameStem(u, word));
  if (!related) { playerPlays(word); return; }

  const verdict = sameStem(related, word) ? 'shares a stem with' : 'might share a stem with';
  askInMessageLine(`⚠ "${word}" ${verdict} "${related}", which was already played.`,
    makeButton('Play it anyway', () => { if (!gameOver && !computerThinking) playerPlays(word); }),
    makeButton('Pick another', () => { setMessage(''); $('input').select(); $('input').focus(); }, true));
}

/** Why `word` can't open the game, or null if it can: any allowed 3-letter word. */
function whyBadOpening(word) {
  if (!/^[a-z]+$/.test(word)) return 'Letters only, please.';
  if (word.length !== 3) return 'Start with a 3-letter word.';
  if (BANNED.has(word)) return `"${word}" isn't allowed (a name, place, brand or abbreviation).`;
  if (!ALL.has(word)) return `"${word}" isn't in my dictionary.`;
  // A few obscure words have no reply at any level, which would be an instant Impossible win.
  if (!computerMoves(word, [word], 'expert').length) return `The computer can't answer "${word}" at any level. Pick another word.`;
  return null;
}

function giveUp() {
  if (gameOver || computerThinking) return;
  if (!used.length) { setMessage('Type any 3-letter word to get things started.'); return; }
  const message = couldHavePlayed(current, used);
  // If there was no genuinely clean move left, the player wasn't really choosing to give up: they were trapped,
  // the same as when the computer's move leaves no legal reply at all.
  const ending = message.startsWith('You could have played') ? 'gaveup' : 'trapped';
  endGame(false, message, ending, activeLevel);
}

/** The first game after the page loads: today's daily word, unless it has already been played today. */
function startFirstGame() {
  newGame(!goesFirst() && lastDailyPlayed() !== dailyNumber());
}

// ---------- Wiring ----------

$('form').addEventListener('submit', submitWord);
$('giveup').addEventListener('click', giveUp);
$('newgame').addEventListener('click', () => {
  // Walking away from a position with nothing to play still counts as the loss it is.
  if (!gameOver && !computerThinking && used.length && isStuck(current, used)) giveUp();
  newGame();
});
$('timelimit').addEventListener('input', showTimeLimit);
$('level').addEventListener('input', showLevel);
// Switching who goes first restarts the game if nobody has played yet; otherwise it applies to the next new game.
for (const radio of document.querySelectorAll('input[name=first]')) {
  radio.addEventListener('change', () => { if (used.length <= 1 && !computerThinking) newGame(currentDaily !== null); });
}
showTimeLimit();
showLevel();

$('resetstats').addEventListener('click', resetRecord);
$('sharerecord').addEventListener('click', shareRecord);
for (const radio of document.querySelectorAll('input[name=recordview]')) radio.addEventListener('change', renderRecord);
// Open the record on the daily tab if there are daily games, otherwise on all games.
document.querySelector(`input[name=recordview][value=${totalFor(record.daily).w + totalFor(record.daily).l ? 'daily' : 'all'}]`).checked = true;
$('sharebtn').addEventListener('click', shareResult);
$('sharetoggle').addEventListener('click', () => {
  $('shareoptions').hidden = !$('shareoptions').hidden;
  $('sharetoggle').setAttribute('aria-expanded', String(!$('shareoptions').hidden));
});
for (const id of ['sharefirst', 'sharelast', 'sharewords']) $(id).addEventListener('change', updateSharePreview);
renderRecord();
renderStreak();
// On small screens start with the rules folded away so the game is on screen.
if (window.matchMedia('(max-width: 600px)').matches) $('rules').open = false;
startFirstGame();
