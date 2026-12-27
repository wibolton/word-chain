'use strict';
/* Code both modes use, loaded just before game.js (vs computer) or solo.js (solo).
 * Each of those defines what differs between the modes and is read from here: DAILY_KEY, STATS_KEY, STREAK_KEY,
 * record, streak, buildShareTextWith and buildRecordShareText. */

// ---------- Page state ----------

const $ = id => document.getElementById(id);
let current;                       // the word in play
let used;                          // every word played so far
let gameOver = false;
let currentDaily = null;               // today's date label (e.g. '18 Dec') if this game opened with the daily word
let currentDailyDay = 0;                             // that day's number, so a game started before midnight still counts for its own day
let lastResult = null;                 // set when a game ends, read by the share text
const MIN_STARTER_MOVES = 3;          // a random starting word needs this many moves from it

// ---------- Board and messages ----------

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
function sadShake() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelector('.card.board').classList.add('sad-shake');
  setTimeout(() => document.querySelector('.card.board').classList.remove('sad-shake'), 700);
}
const CONFETTI_COLOURS = ['#e27d62', '#4fae95', '#f2c14e', '#6c8ef5', '#d77fd2'];

// ---------- Turn timer ----------

const TIMER_STEP_SECONDS = 10;
let timerId = null;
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

// ---------- The daily word ----------

const DAILY_EPOCH = Date.UTC(2026, 11, 18);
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

// ---------- Streak and record ----------

function saveStreak() {
  try { localStorage.setItem(STREAK_KEY, JSON.stringify(streak)); } catch (e) { /* private mode: keep in memory only */ }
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
function saveRecord() {
  try { localStorage.setItem(STATS_KEY, JSON.stringify(record)); } catch (e) { /* private mode: keep in memory only */ }
}

// ---------- Sharing ----------

const LOSS_ICON = { trapped: '🧱', gaveup: '🏳️', timeout: '⏰' };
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
