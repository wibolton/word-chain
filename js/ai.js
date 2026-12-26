'use strict';
/* The computer player. */

/**
 * Moves the computer may make at `level`.
 * The computer never plays a word that even loosely shares a stem with one already used, unlike the player, who
 * may (with a warning). If that leaves no move, the computer is simply stuck: see computerStuck in game.js.
 */
function computerMoves(current, used, level) {
  return legalMoves(current, used, VOCAB[level], true);
}

const EASY_MIN_REPLIES = 8;      // Easy avoids moves that leave the player this many replies or fewer
const MEDIUM_MIN_REPLIES = 3;    // Medium avoids moves that leave the player this many replies or fewer
const HARD_SHARE = 0.30;         // Hard picks at random from this share (the very best ones)
const RECALL_SCALE = 6000;       // a word this common (frequency rank) is one a person will nearly always think of
const DEAD_END_WEIGHT = 2;       // Impossible: a reply that leaves the computer stuck counts this much extra

/** How likely a person is to think of `word` when they need a reply: 1 for everyday words, less for rare ones. */
const recallChance = word => Math.min(1, RECALL_SCALE / (commonness(word) + 1));

/** Replies the human has after `move`, counting rare words for less than everyday ones. */
function replyPressure(move, used) {
  return legalMoves(move, used.concat(move)).reduce((sum, reply) => sum + recallChance(reply), 0);
}

/** Like replyPressure, but replies that would leave the computer with no move count extra: it avoids those traps. */
function lookAheadPressure(move, used, level) {
  const after = used.concat(move);
  return legalMoves(move, after).reduce((sum, reply) => {
    const trapsComputer = computerMoves(reply, after.concat(reply), level).length === 0;
    return sum + recallChance(reply) * (1 + (trapsComputer ? DEAD_END_WEIGHT : 0));
  }, 0);
}

/**
 * Choose a move. Calibrated by simulation against a player who recalls common words much more easily than rare ones.
 *   Easy:       random, avoiding moves that leave the player a handful of replies or fewer.
 *   Medium:     random, avoiding moves that leave the player three replies or fewer.
 *   Hard:       random pick from the best 30% (ranked by how few replies a person would actually think of).
 *   Impossible: always the move that leaves the fewest likely replies, looking one move further ahead to avoid
 *               positions where the player can answer with a word that leaves the computer stuck.
 * Only Impossible always takes a move that wins outright; at the other levels a win is just one of the options.
 */
function pickMove(moves, used, level) {
  if (level === 'easy' || level === 'medium') {
    const minReplies = level === 'easy' ? EASY_MIN_REPLIES : MEDIUM_MIN_REPLIES;
    const ranked = moves.map(move => ({ move, replies: legalMoves(move, used.concat(move)).length }));
    const roomy = ranked.filter(r => r.replies > minReplies);
    const pool = roomy.length ? roomy : ranked;
    return pool[Math.floor(Math.random() * pool.length)].move;
  }

  if (level === 'expert') {
    const scored = moves.map(move => ({ move, score: lookAheadPressure(move, used, level) }));
    const lowest = Math.min(...scored.map(s => s.score));
    return scored.filter(s => s.score <= lowest + 1e-9)
                 .reduce((a, b) => (commonness(b.move) < commonness(a.move) ? b : a)).move;
  }

  // Hard: rank by how few replies a person would actually think of, then pick from the best few.
  const ranked = moves.map(move => ({ move, score: replyPressure(move, used) })).sort((a, b) => a.score - b.score);
  const best = ranked.slice(0, Math.max(2, Math.ceil(ranked.length * HARD_SHARE)));
  return best[Math.floor(Math.random() * best.length)].move;
}

/** The next level up (from `level`) at which the computer still has a move, or undefined. */
function nextLevelWithMoves(current, used, level) {
  const here = LEVELS.findIndex(l => l.id === level);
  return LEVELS.slice(here + 1).map(l => l.id).find(id => computerMoves(current, used, id).length);
}
