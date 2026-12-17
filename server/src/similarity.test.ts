import { test } from "node:test";
import assert from "node:assert/strict";
import jpeg from "jpeg-js";

import { photoDistance, photosLookAlike } from "./similarity";

type Pixels = (x: number, y: number) => [number, number, number];

function photo(size: number, pixels: Pixels, quality = 90): string {
  const data = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixels(x / size, y / size);
      data.set([r, g, b, 255], (y * size + x) * 4);
    }
  return jpeg.encode({ width: size, height: size, data }, quality).data.toString("base64");
}

// Smooth shapes and gradients, so the hash has real structure to work with.
const portrait: Pixels = (x, y) => {
  const face = Math.hypot(x - 0.5, y - 0.42) < 0.22 ? 90 : 0;
  return [60 + 120 * y + face, 90 + 80 * Math.sin(6 * x) + face, 160 - 100 * x];
};
const landscape: Pixels = (x, y) => {
  const sky = y < 0.45 + 0.1 * Math.sin(9 * x);
  return sky ? [120 + 100 * x, 170, 230] : [40, 110 + 90 * y * x, 50 + 60 * Math.cos(7 * y)];
};

test("a re-encoded or thumbnail copy of a photo looks alike", () => {
  const original = photo(640, portrait);
  assert.equal(photosLookAlike(original, photo(640, portrait, 50)), true);
  assert.equal(photosLookAlike(original, photo(100, portrait, 75)), true);
});

test("different photos don't look alike", () => {
  const distance = photoDistance(photo(640, portrait), photo(640, landscape));
  assert.ok(distance !== undefined && distance > 10, `distance ${distance}`);
  assert.equal(photosLookAlike(photo(640, portrait), photo(640, landscape)), false);
});

test("photos without left-to-right detail are never treated as alike", () => {
  const red = photo(64, () => [200, 30, 30]);
  const blue = photo(64, () => [30, 30, 200]);
  assert.equal(photosLookAlike(red, blue), false);

  const darkTop = photo(64, (_x, y) => [255 * y, 255 * y, 255 * y]);
  const lightTop = photo(64, (_x, y) => [255 * (1 - y), 255 * (1 - y), 255 * (1 - y)]);
  assert.equal(photosLookAlike(darkTop, lightTop), false);
});

test("photos that can't be decoded never look alike", () => {
  const notJpeg = Buffer.from("not a jpeg").toString("base64");
  assert.equal(photosLookAlike(notJpeg, notJpeg), false);
});
