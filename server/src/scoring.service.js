function replayKeys(text, keys) {
  let cursor = 0, correct = 0, total = 0, errors = 0;
  let wrongPending = false;
  for (const key of [...keys].sort((a, b) => a.t - b.t)) {
    if (key.k === "Backspace") {
      if (wrongPending) wrongPending = false;
      else if (cursor > 0) cursor--;
      continue;
    }
    if (!key.k || key.k.length !== 1) continue;
    total++;
    if (wrongPending) continue;
    if (text[cursor] === key.k) { cursor++; correct++; } else { errors++; wrongPending = true; }
  }
  return { cursor, correct, total, uncorrectedErrors: errors, accuracy: total ? (correct / total) * 100 : 100, wrongPending, done: cursor >= text.length };
}

function finishResult(text, keys, elapsed, blurred = false) {
  const replay = replayKeys(text, keys);
  const minutes = elapsed / 60000;
  const grossWpm = minutes ? (replay.correct / 5) / minutes : 0;
  const netWpm = Math.max(0, grossWpm - (replay.uncorrectedErrors / minutes || 0));
  const intervals = keys.filter((k) => k.k !== "Backspace").slice(1).map((k, i) => k.t - keys[i].t).filter((n) => n >= 0);
  const mean = intervals.reduce((a, b) => a + b, 0) / (intervals.length || 1);
  const variance = intervals.length > 1 ? intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / intervals.length : 0;
  const lowVariance = intervals.length >= 50 && Math.sqrt(variance) < 12;
  const hardPaste = keys.some((k) => k.k === "__PASTE__");
  const impossibleFirst = keys.some((k) => k.k && k.k !== "Backspace" && k.t < 120);
  const weightedScore = (lowVariance ? 0.6 : 0) + (blurred ? 0.4 : 0) + (impossibleFirst ? 0.3 : 0);
  const flagged = netWpm > 220 || hardPaste || weightedScore >= 0.8;
  return {
    place: 1,
    grossWpm: Math.round(grossWpm),
    netWpm: Math.round(netWpm),
    acc: Number(replay.accuracy.toFixed(1)),
    timeMs: elapsed,
    flagged,
    reasons: [netWpm > 220 ? "SPEED_CEILING" : "", lowVariance ? "LOW_VARIANCE" : "", hardPaste ? "PASTE" : "", blurred ? "BLUR" : "", impossibleFirst ? "IMPOSSIBLE_FIRST_KEY" : ""].filter(Boolean)
  };
}

module.exports = { replayKeys, finishResult };
