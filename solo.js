'use strict';
/* Solo mode: no opponent. Find the longest word you can - and build as long a chain as you can along the way. */

const $ = id => document.getElementById(id);
const SHARE_URL = 'https://wibolton.github.io/word-chain/solo.html';

const MIN_STARTER_MOVES = 3;

let current;
let used;
let gameOver = false;
let gameTouched = false;               // true once the player has played a word this game (incl. their own opener)
let lastResult = null;                 // set when a game ends, read by the share text
let longestWord = '';                  // the longest word played so far this game - the main goal
let startingBestChain = 0;             // this game's book's longest chain, as of when the game began
let startingBestWordLen = 0;           // ...and its longest word's length, as of when the game began
const MILESTONE_LEN = 8;     // a word this long or longer gets the confetti/trophy treatment, same game or not
let reachedMilestone = false;  // true once this game has already celebrated a milestone word (only fires once)

// ---------- Turn timer ----------
let timerId = null;
const TIMER_STEP_SECONDS = 10;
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
  if (!seconds) return;
  const deadline = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    $('clock').textContent = '⏱ ' + left + 's';
    $('clock').style.color = left <= 5 ? 'var(--cpu)' : 'var(--ink)';
    if (left === 0) {
      stopClock();
      // Running out of time with nothing left to play is being trapped, not being slow.
      if (!gameOver) endGame(`Time's up! ${pathToLonger(used, longestWord.length)}`.trim(), isStuck(current, used) ? 'trapped' : 'timeout');
    }
  };
  tick();
  timerId = setInterval(tick, 250);
}

function sadShake() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelector('.card.board').classList.add('sad-shake');
  setTimeout(() => document.querySelector('.card.board').classList.remove('sad-shake'), 700);
}

// ---------- Milestone word (confetti + trophy) ----------
const CONFETTI_COLOURS = ['#e27d62', '#4fae95', '#f2c14e', '#6c8ef5', '#d77fd2'];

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
    box.appendChild(piece);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4000);
}

function showTrophy() {
  const wins = record.daily.eightLetterCount + record.other.eightLetterCount;
  const badge = $('trophy');
  badge.hidden = !wins;
  badge.textContent = wins > 1 ? `🏆×${wins}` : wins ? '🏆' : '';
  badge.title = wins ? `You have reached ${MILESTONE_LEN}+ letters ${wins === 1 ? 'once' : wins + ' times'}.` : '';
}

/** Reaching a long word doesn't end the game, unlike beating Impossible in vs mode - play carries straight on. */
function celebrateMilestone() {
  const book = currentDaily ? record.daily : record.other;
  book.eightLetterCount++;
  saveRecord();
  showTrophy();
  confetti();
}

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

/** The end-of-game headline: a bold main line, and an optional smaller line underneath for secondary facts. */
function setHeadline(main, sub) {
  const el = $('result');
  if (!main) { el.replaceChildren(); return; }
  const mainLine = document.createElement('div');
  mainLine.textContent = main;
  const children = [mainLine];
  if (sub) {
    const subLine = document.createElement('div');
    subLine.className = 'result-sub';
    subLine.textContent = sub;
    children.push(subLine);
  }
  el.replaceChildren(...children);
}
function setMessage(text) { $('msg').textContent = text; $('msg').classList.remove('prompt'); }

/** The score line: blank until there's a word in play, then the longest word's letter count so far - the
 * actual word stays hidden until the game ends - over "best N", with the chain length shown underneath. */
function updateScoreLine() {
  const el = $('score');
  if (!gameTouched) { el.querySelector('.num').textContent = ''; el.querySelector('.sub').textContent = ''; $('chainsub').textContent = ''; return; }
  const bestLen = Math.max(record.daily.bestWord.length, record.other.bestWord.length);
  el.querySelector('.num').textContent = longestWord.length;
  el.querySelector('.sub').textContent = bestLen ? `best ${bestLen}` : '';
  const count = used.length - 1;   // the starter doesn't count as a word you played
  $('chainsub').textContent = `chain: ${count} word${count === 1 ? '' : 's'}`;
}

function addToHistory(word) {
  const chip = document.createElement('span');
  chip.className = 'chip you';
  chip.textContent = word;
  $('history').appendChild(chip);
}

function makeButton(label, onClick, secondary = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.className = 'inline-btn' + (secondary ? ' alt' : '');
  b.addEventListener('click', onClick);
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

function setPlayerControls(enabled) {
  $('input').disabled = !enabled;
  $('go').disabled = !enabled;
  $('giveup').disabled = !enabled;
  if (enabled) $('input').value = '';
}

// A good opener has room to grow: a few moves of its own, not a near-instant dead end.
function isGoodStarter(word) {
  if (NOT_STARTERS.has(word) || ODD_STARTERS.has(word)) return false;
  const moves = legalMoves(word, [word]);
  return moves.length >= MIN_STARTER_MOVES;
}

let starterPool = null;
function randomStarter() {
  if (!starterPool) starterPool = [...VOCAB.easy].filter(w => w.length === 3 && isGoodStarter(w));
  return starterPool[Math.floor(Math.random() * starterPool.length)];
}

function whyBadOpening(word) {
  if (!/^[a-z]+$/.test(word)) return 'Letters only, please.';
  if (word.length !== 3) return 'Start with a 3-letter word.';
  if (BANNED.has(word)) return `"${word}" isn't allowed (a name, place, brand or abbreviation).`;
  if (!ALL.has(word)) return `"${word}" isn't in my dictionary.`;
  return null;
}

// Picking your own starting word only makes sense for a random game: the daily word is the same for everyone.
const chooseOwnStarter = () => document.querySelector('input[name="starter"]:checked')?.value === 'me';
function updateStarterOption() {
  const unlocked = lastDailyPlayed() === dailyNumber();
  $('startersetting').hidden = !unlocked;
  if (!unlocked) document.querySelector('input[name="starter"][value="random"]').checked = true;
  showStarterHint();
}

/** The line under the starting-word choice describes whichever option is selected. */
function showStarterHint() {
  $('starterhint').textContent = chooseOwnStarter()
    ? 'Pick your own 3-letter word to start from.'
    : 'The computer picks a random 3-letter word to start from.';
}

// ---------- The daily word ----------
// Same word, same calendar date, as the vs-computer game - but whether *this* mode's daily has been
// played today is tracked separately, under its own key.
const DAILY_KEY = 'wordchain.solo.dailyPlayed';
const DAILY_EPOCH = Date.UTC(2026, 11, 18);
let currentDaily = null;               // today's date label (e.g. '18 Dec') if this game opened with the daily word
let currentDailyDay = 0;

function dailyNumber(date = new Date()) {
  const midnight = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((midnight - DAILY_EPOCH) / 86400000) + 1;
}
const dailyLabel = (date = new Date()) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
function dayOfYearIndex(date) {
  return Math.round((Date.UTC(2024, date.getMonth(), date.getDate()) - Date.UTC(2024, 0, 1)) / 86400000);
}
const dailyWord = (date = new Date()) => DAILY_WORDS[dayOfYearIndex(date)];

let dailyPlayedInMemory = 0;
function lastDailyPlayed() {
  try { return Math.max(+localStorage.getItem(DAILY_KEY) || 0, dailyPlayedInMemory); } catch (e) { return dailyPlayedInMemory; }
}
function markDailyPlayed(day) {
  dailyPlayedInMemory = Math.max(dailyPlayedInMemory, day);
  try { localStorage.setItem(DAILY_KEY, String(day)); } catch (e) { /* private mode: it will offer the daily word again */ }
  updateStarterOption();
}

// ---------- Daily streak ----------
// Consecutive days the daily word was played, win or lose doesn't apply here - every finished solo game counts.
const STREAK_KEY = 'wordchain.streak.solo';
let streak = loadStreak();

function loadStreak() {
  try {
    const saved = JSON.parse(localStorage.getItem(STREAK_KEY) || '{}');
    const history = {};
    if (saved.history && typeof saved.history === 'object') {
      for (const [day, entry] of Object.entries(saved.history)) history[+day] = entry;
    }
    return { current: +saved.current || 0, longest: +saved.longest || 0, lastDay: +saved.lastDay || 0, history };
  } catch (e) { return { current: 0, longest: 0, lastDay: 0, history: {} }; }
}

function saveStreak() {
  try { localStorage.setItem(STREAK_KEY, JSON.stringify(streak)); } catch (e) { /* private mode: keep in memory only */ }
}

/** Each digit of n as its own keycap emoji, e.g. 9 -> "9️⃣", 11 -> "1️⃣1️⃣" - the day's longest word length, at a glance. */
function digitEmoji(n) { return [...String(n)].map(d => d + '\uFE0F\u20E3').join(''); }

function updateStreak(day, wordLen) {
  if (streak.lastDay === day) return;              // today's game is already recorded (shouldn't normally happen)
  streak.current = streak.lastDay === day - 1 ? streak.current + 1 : 1;
  streak.longest = Math.max(streak.longest, streak.current);
  streak.lastDay = day;
  streak.history[day] = digitEmoji(wordLen);
  for (const key of Object.keys(streak.history)) if (+key < day - 6) delete streak.history[key];
  saveStreak();
  renderStreak();
}

/** The streak line shown on the page and copied into the record share text, e.g. "6️⃣8️⃣⬜9️⃣…  🔥 3 days in a row". */
function streakLine() {
  if (!streak.current) return null;
  const days = n => n === 1 ? '1 day' : `${n} days`;
  const today = dailyNumber();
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

// ---------- Record ----------
const STATS_KEY = 'wordchain.solo.record';
const emptyBook = () => ({ games: 0, totalWords: 0, totalLongestWordLen: 0, bestChain: 0, bestWord: '', eightLetterCount: 0 });

// Older saves only knew about chain length, under the key "best". Carry that number over as bestChain.
// The milestone counter was once named nineLetterCount; carry saved counts over to eightLetterCount.
function migrateBook(saved) {
  const book = { ...emptyBook(), ...saved };
  if (!book.bestChain && saved && saved.best) book.bestChain = saved.best;
  if (saved && saved.nineLetterCount && !saved.eightLetterCount) book.eightLetterCount = saved.nineLetterCount;
  delete book.best;
  delete book.nineLetterCount;
  return book;
}

let record = { daily: emptyBook(), other: emptyBook() };

function loadRecord() {
  try {
    const saved = JSON.parse(localStorage.getItem(STATS_KEY));
    if (saved) record = { daily: migrateBook(saved.daily), other: migrateBook(saved.other) };
  } catch (e) { /* ignore, start fresh */ }
}
function saveRecord() {
  try { localStorage.setItem(STATS_KEY, JSON.stringify(record)); } catch (e) { /* private mode: not saved */ }
}

const allGames = () => ({
  games: record.daily.games + record.other.games,
  totalWords: record.daily.totalWords + record.other.totalWords,
  totalLongestWordLen: record.daily.totalLongestWordLen + record.other.totalLongestWordLen,
  bestChain: Math.max(record.daily.bestChain, record.other.bestChain),
  bestWord: [record.daily.bestWord, record.other.bestWord].sort((a, b) => b.length - a.length)[0],
});

function recordResult(score, wordLen) {
  const book = record[currentDaily ? 'daily' : 'other'];
  book.games++;
  book.totalWords += score;
  book.totalLongestWordLen += wordLen;
  if (score > book.bestChain) book.bestChain = score;
  saveRecord();
  renderRecord();
}

/** Bump this game's book's best word the moment you beat it, rather than waiting for the game to end. */
function liveUpdateBestWord(word) {
  const book = record[currentDaily ? 'daily' : 'other'];
  if (word.length > book.bestWord.length) {
    book.bestWord = word;
    saveRecord();
    renderRecord();
    updateScoreLine();
  }
}

function bookLine(book) {
  if (!book.games) return 'No games yet.';
  const avg = (book.totalWords / book.games).toFixed(1);
  const avgWordLen = (book.totalLongestWordLen / book.games).toFixed(1);
  const word = book.bestWord ? `"${book.bestWord}" (${book.bestWord.length} letters)` : '—';
  return `Longest word: ${word} · longest chain ${book.bestChain} · ${book.games} game${book.games === 1 ? '' : 's'} played · avg chain ${avg} · avg longest word ${avgWordLen} letters`;
}

function statRow(label, value) {
  const row = document.createElement('div');
  row.className = 'stat-row';
  const l = document.createElement('span');
  l.textContent = label;
  const v = document.createElement('span');
  v.textContent = value;
  row.append(l, v);
  return row;
}

function renderRecord() {
  const view = document.querySelector('input[name="recordview"]:checked').value;
  const book = view === 'daily' ? record.daily : allGames();
  if (!book.games) {
    $('recordrows').replaceChildren(statRow('Games played', '0'));
  } else {
    const avg = (book.totalWords / book.games).toFixed(1);
    const avgWordLen = (book.totalLongestWordLen / book.games).toFixed(1);
    const word = book.bestWord ? `"${book.bestWord}" (${book.bestWord.length} letters)` : '—';
    // Rarest word isn't split by Daily word / All games like the rest.
    const rarest = funStats.rarestWord ? `"${funStats.rarestWord.word}" (${funStats.rarestWord.rareness}/100)` : '—';
    $('recordrows').replaceChildren(
      statRow('Longest word', word),
      statRow('Longest chain', `${book.bestChain} word${book.bestChain === 1 ? '' : 's'}`),
      statRow('Rarest word', rarest),
      statRow('Games played', String(book.games)),
      statRow('Average chain', avg),
      statRow('Avg longest word', `${avgWordLen} letters`),
    );
  }
}

function resetRecord() {
  if (!confirm('Reset your solo record? This can\'t be undone.')) return;
  record = { daily: emptyBook(), other: emptyBook() };
  saveRecord();
  resetFunStats();
  renderRecord();
  showTrophy();
  updateScoreLine();
}

// ---------- Game flow ----------
function newGame(daily = false) {
  updateStarterOption();
  const playerPicks = !daily && chooseOwnStarter();
  if (daily) {
    current = dailyWord();
    currentDaily = dailyLabel();
    currentDailyDay = dailyNumber();
  } else {
    current = playerPicks ? '' : randomStarter();
    currentDaily = null;
    currentDailyDay = 0;
  }
  used = playerPicks ? [] : [current];
  gameOver = false;
  gameTouched = false;
  lastResult = null;
  longestWord = '';
  reachedMilestone = false;
  $('dailycta').hidden = true;
  const book = currentDaily ? record.daily : record.other;
  startingBestChain = book.bestChain;
  startingBestWordLen = book.bestWord.length;
  stopClock();
  $('history').innerHTML = '';
  if (!playerPicks) addToHistory(current);
  setHeadline('');
  $('share').hidden = true;
  setMessage('');
  updateScoreLine();
  setCurrentWord();
  $('input').placeholder = playerPicks ? 'any 3-letter word' : 'your word';
  setStatus(playerPicks ? 'Pick any 3-letter word to start.' : currentDaily ? `Today's word: the same start for everyone. Your move!` : 'Your move!');
  setPlayerControls(true);
  $('input').focus();
  if (!playerPicks) startClock();         // the timer only runs once there is a word to answer
}

function endGame(reason, ending) {
  if (currentDaily) markDailyPlayed(currentDailyDay);     // ...or if the game ended without a move (time ran out, gave up)
  gameOver = true;
  stopClock();
  setPlayerControls(false);
  const score = used.length - 1;
  const isBestWord = longestWord.length > startingBestWordLen;
  const isBestChain = score > startingBestChain;
  recordResult(score, longestWord.length);
  $('dailycta').hidden = !currentDaily;
  if (currentDaily) updateStreak(currentDailyDay, longestWord.length);
  setStatus(reason);
  const main = longestWord
    ? `🧠 "${longestWord}" (${longestWord.length} letters)`
    : `🧠 ${score === 1 ? '1 word' : score + ' words'}`;
  const subParts = [];
  if (isBestWord) subParts.push('New longest word!');
  if (isBestChain) subParts.push(`Longest chain yet: ${score}`);
  setHeadline(main, subParts.join(' · '));
  sadShake();   // every solo game ends this way - there's no win state to celebrate instead
  updateScoreLine();
  showShare(score, ending, isBestWord);
}

function playWord(word) {
  if (currentDaily) markDailyPlayed(currentDailyDay);
  gameTouched = true;
  stopClock();
  current = word;
  used.push(word);
  addToHistory(word);
  if (word.length > longestWord.length) longestWord = word;
  if (!reachedMilestone && word.length >= MILESTONE_LEN) { reachedMilestone = true; celebrateMilestone(); }
  setCurrentWord();
  updateScoreLine();
  $('input').value = '';
  $('input').focus();   // tapping "Play" can blur the box on mobile; take the cursor straight back to it
  liveUpdateBestWord(word);
  const wordRareness = noteWordPlayed(word);
  if (isWowWorthy(word)) wowReaction(word, wordRareness);
  setStatus('Keep going!');
  startClock();
}

function submitWord(event) {
  event.preventDefault();
  if (gameOver) return;
  const word = $('input').value.trim().toLowerCase();
  if (!used.length) {                                   // opening word chosen by the player
    const problem = whyBadOpening(word);
    if (problem) { setMessage(problem); return; }
    $('input').placeholder = 'your word';
    setMessage('');
    playWord(word);
    return;
  }
  const problem = whyIllegal(current, word, used);
  if (problem) { setMessage(problem); return; }

  const related = used.find(u => possiblySameStem(u, word));
  if (!related) { setMessage(''); playWord(word); return; }

  const verdict = sameStem(related, word) ? 'shares a stem with' : 'might share a stem with';
  askInMessageLine(`⚠ "${word}" ${verdict} "${related}", which was already played.`,
    makeButton('Play it anyway', () => { if (!gameOver) { setMessage(''); playWord(word); } }),
    makeButton('Pick another', () => { setMessage(''); $('input').select(); $('input').focus(); }, true));
}

function giveUp() {
  if (gameOver) return;
  if (!used.length) { setMessage('Type any 3-letter word to get things started.'); return; }
  const ending = isStuck(current, used) ? 'trapped' : 'gaveup';
  const opening = ending === 'trapped' ? 'You were stuck: there really was no move.' : '';
  endGame(`${opening} ${pathToLonger(used, longestWord.length) || couldHavePlayed(current, used)}`.trim(), ending);
}

// ---------- Sharing ----------
const LOSS_ICON = { trapped: '🧱', gaveup: '🏳️', timeout: '⏰' };

function showShare(score, ending, isBestWord) {
  lastResult = { score, ending, isBestWord, longestWord, daily: currentDaily };
  $('share').hidden = false;
  updateSharePreview();
}

function buildShareTextWith({ includeFirstWord, includeLastWord, includeFullChain }) {
  const { score, ending, isBestWord, longestWord, daily } = lastResult;
  const icon = LOSS_ICON[ending] || '🧱';
  const first = includeFirstWord ? used[0].toUpperCase() : '';
  const last = includeLastWord && used.length > 1 ? used[used.length - 1].toUpperCase() : '';
  const wordPart = longestWord ? `"${longestWord}" (${longestWord.length})` : `${score === 1 ? '1 word' : score + ' words'}`;
  const lastPart = last && `${isBestWord ? ' Ended' : ', ended'} on ${last}`;
  const headline = `🧠 ${wordPart}${isBestWord ? ' - new best!' : ''}${lastPart} ${icon}`;
  const title = daily
    ? `Word Chain Solo, daily word (${daily}${first && `: ${first}`})`
    : `Word Chain Solo${first && `, starting word ${first}`}`;
  const lines = [title, headline];
  if (includeFullChain) {
    const flow = [...document.querySelectorAll('#history .chip')].map(c => c.textContent);
    flow.push(icon);
    lines.push(flow.join(' → '));
  }
  lines.push('', 'Can you beat it? ' + SHARE_URL);
  return lines.join('\n');
}

function buildRecordShareText() {
  // Only the view that's selected on the record panel: its games, not both.
  const daily = document.querySelector('input[name="recordview"]:checked').value === 'daily';
  const lines = ['Word Chain Solo: my record', daily ? `Daily word: ${bookLine(record.daily)}` : `All games: ${bookLine(allGames())}`,
    funStats.rarestWord ? `Rarest word: "${funStats.rarestWord.word}" (${funStats.rarestWord.rareness}/100)` : null, streakLine()];
  lines.push('', 'Can you beat it? ' + SHARE_URL);
  return lines.filter(line => line !== null).join('\n');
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

async function sendShare(text, button, idleLabel, fallback) {
  const done = label => { button.textContent = label; setTimeout(() => { button.textContent = idleLabel; }, 2000); };
  try {
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ text });
    } else {
      await navigator.clipboard.writeText(text);
      done('Copied!');
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    fallback.textContent = text;
    fallback.hidden = false;
    window.getSelection().selectAllChildren(fallback);
    done('Now copy the text');
  }
}

const shareResult = () => sendShare(buildShareText(), $('sharebtn'), 'Share result', $('sharepreview'));
const shareRecord = () => sendShare(buildRecordShareText(), $('sharerecord'), 'Share record', $('recordsharetext'));

$('form').addEventListener('submit', submitWord);
$('giveup').addEventListener('click', giveUp);
$('newgame').addEventListener('click', () => {
  // Walking away from a position with nothing to play still ends the game properly, so it goes in the record.
  if (!gameOver && used.length && isStuck(current, used)) giveUp();
  newGame(false);
});
for (const id of ['sharefirst', 'sharelast', 'sharewords']) $(id).addEventListener('change', updateSharePreview);
$('sharebtn').addEventListener('click', shareResult);
$('sharetoggle').addEventListener('click', () => {
  $('shareoptions').hidden = !$('shareoptions').hidden;
  $('sharetoggle').setAttribute('aria-expanded', String(!$('shareoptions').hidden));
});
$('sharerecord').addEventListener('click', shareRecord);
$('resetstats').addEventListener('click', resetRecord);
document.querySelectorAll('input[name="recordview"]').forEach(r => r.addEventListener('change', renderRecord));
$('timelimit').addEventListener('input', showTimeLimit);
document.querySelectorAll('input[name="starter"]').forEach(r => r.addEventListener('change', () => {
  // Nothing played yet this game? Switch the board over right away, instead of waiting for "New game".
  showStarterHint();
  if (!currentDaily && !gameTouched && !gameOver) newGame(false);
}));

loadRecord();
// Open the record on the daily tab if there are daily games, otherwise on all games.
document.querySelector(`input[name="recordview"][value="${record.daily.games ? 'daily' : 'all'}"]`).checked = true;
renderRecord();
renderStreak();
showTrophy();
showTimeLimit();
newGame(lastDailyPlayed() < dailyNumber());
