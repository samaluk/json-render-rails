import { gen } from "@anomaly/tear/pbt";

const encoder = new TextEncoder();
const isContinuation = (byte) => (byte & 0xc0) === 0x80;

// One-, two-, three- and four-byte characters, a joined emoji, and characters
// that JSON permits unescaped but other line splitters treat as newlines.
export const text = gen.constantFrom("Ada", "Zoë", "東京", "👩‍🚀", "a\u2028b\u0085", "");

/** How the same patches travel. Cuts aim at character and line boundaries as well as arbitrary bytes. */
export const transport = gen.record({
  finalNewline: gen.bool(),
  lineEnding: gen.constantFrom("\n", "\r\n", "\n\n"),
  cuts: gen.array(gen.record({
    near: gen.constantFrom("anywhere", "character", "newline"),
    at: gen.int({ min: 0, max: 2_000 }),
  }), { maxLength: 6 }),
});

export function encodeStream(lines, { lineEnding, finalNewline }) {
  return encoder.encode(lines.join(lineEnding) + (finalNewline ? lineEnding : ""));
}

function cutPositions(bytes, near) {
  const positions = [];
  for (let index = 1; index < bytes.length; index += 1) {
    if (near === "anywhere" ||
        (near === "character" && isContinuation(bytes[index])) ||
        (near === "newline" && (bytes[index] === 0x0a || bytes[index - 1] === 0x0a))) positions.push(index);
  }
  return positions;
}

/** Split bytes for one transport and label the boundaries that were really hit. */
export function splitStream(bytes, { cuts }, collect = () => {}) {
  const points = new Set();
  for (const { near, at } of cuts) {
    const positions = cutPositions(bytes, near);
    if (positions.length > 0) points.add(positions[at % positions.length]);
  }
  const boundaries = [0, ...[...points].sort((a, b) => a - b), bytes.length];
  if ([...points].some((point) => isContinuation(bytes[point]))) collect("split inside a character");
  if ([...points].some((point) => bytes[point] === 0x0a)) collect("split before a newline");
  return boundaries.slice(1).map((end, index) => bytes.slice(boundaries[index], end));
}
