import jpeg from "jpeg-js";

/**
 * Max differing bits (of 64) for two photos to count as the same picture.
 * On sample photos, a re-encoded, brightened, or 100px-thumbnail copy of the
 * same photo differed by at most 8 bits; different photos by at least 20.
 * Erring low only means asking about a photo that could have been skipped.
 */
const SAME_PHOTO_MAX_DISTANCE = 10;

const COLS = 9;
const ROWS = 8;

// A photo needs at least this many of its 64 adjacent cell pairs to differ in
// brightness by more than this (out of 255) to be compared at all.
const MIN_DISTINCT_PAIRS = 8;
const MIN_PAIR_DIFFERENCE = 2;

/**
 * A 64-bit difference hash: shrink the photo to a 9x8 grayscale grid and
 * record, for each pair of horizontally adjacent cells, whether the left one
 * is brighter. Re-encoding and resizing barely change it.
 */
function differenceHash(jpegBase64: string): boolean[] | undefined {
  let image;
  try {
    image = jpeg.decode(Buffer.from(jpegBase64, "base64"), {
      useTArray: true,
      maxResolutionInMP: 50,
      maxMemoryUsageInMB: 256,
    });
  } catch {
    return undefined;
  }
  const { width, height, data } = image;
  if (!width || !height) return undefined;

  const sums = new Float64Array(COLS * ROWS);
  const counts = new Uint32Array(COLS * ROWS);
  for (let y = 0; y < height; y++) {
    const rowStart = Math.floor((y * ROWS) / height) * COLS;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const cell = rowStart + Math.floor((x * COLS) / width);
      sums[cell] += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      counts[cell]++;
    }
  }

  const bits: boolean[] = [];
  let distinctPairs = 0;
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS - 1; col++) {
      const cell = row * COLS + col;
      const difference = sums[cell] / counts[cell] - sums[cell + 1] / counts[cell + 1];
      bits.push(difference > 0);
      if (Math.abs(difference) > MIN_PAIR_DIFFERENCE) distinctPairs++;
    }
  }
  // Without enough left-to-right detail (e.g. a solid color, or a top-to-bottom
  // gradient), the bits mostly reflect compression noise, which different
  // photos can share. Treat such a photo as inconclusive, not as a match.
  if (distinctPairs < MIN_DISTINCT_PAIRS) return undefined;
  return bits;
}

/** How many of the 64 hash bits differ between two base64 JPEG photos. */
export function photoDistance(a: string, b: string): number | undefined {
  const hashA = differenceHash(a);
  const hashB = differenceHash(b);
  if (!hashA || !hashB) return undefined;

  let distance = 0;
  for (let i = 0; i < hashA.length; i++) if (hashA[i] !== hashB[i]) distance++;
  return distance;
}

/**
 * Whether two base64 JPEG photos show the same picture, even if one was
 * re-encoded or resized (as Google does on upload). Returns false if either
 * photo can't be decoded or has too little detail to compare.
 */
export function photosLookAlike(a: string, b: string): boolean {
  const distance = photoDistance(a, b);
  return distance !== undefined && distance <= SAME_PHOTO_MAX_DISTANCE;
}
