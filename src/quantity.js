// How many of each sort to make. Every function returns a Map of char -> count.

// Approximate letter frequency in English, percent.
const FREQUENCY = {
  a: 8.2, b: 1.5, c: 2.8, d: 4.3, e: 12.7, f: 2.2, g: 2.0, h: 6.1, i: 7.0, j: 0.15,
  k: 0.77, l: 4.0, m: 2.4, n: 6.7, o: 7.5, p: 1.9, q: 0.095, r: 6.0, s: 6.3, t: 9.1,
  u: 2.8, v: 0.98, w: 2.4, x: 0.15, y: 2.0, z: 0.074,
};

export function sameOfEach(chars, count) {
  return new Map([...chars].map((c) => [c, count]));
}

/** Exactly the sorts needed to set `text` all at once. */
export function forText(text) {
  const counts = new Map();
  for (const char of text) {
    if (/\s/.test(char)) continue;
    counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  return counts;
}

/**
 * A type founder's style of fount, sized by the number of capital A and
 * lowercase a (as in "5A 15a"). An approximation for English text.
 */
export function englishFount(chars, capitals, lowercase) {
  const share = (letter, base) =>
    base > 0 ? Math.max(2, Math.round((base * FREQUENCY[letter]) / FREQUENCY.a)) : 0;
  return new Map([...chars].map((char) => {
    if (/[a-z]/.test(char)) return [char, share(char, lowercase)];
    if (/[A-Z]/.test(char)) return [char, share(char.toLowerCase(), capitals)];
    if (/[0-9]/.test(char)) return [char, Math.max(2, Math.round(lowercase * 0.6))];
    if ('.,'.includes(char)) return [char, Math.max(2, lowercase)];
    return [char, Math.max(2, Math.round(lowercase * 0.3))];
  }));
}
