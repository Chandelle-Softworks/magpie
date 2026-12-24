// What the perched magpie's eyes tell her about a picture. A small image model (TinyCLIP, see
// android/brain/README.md) turns a picture into 512 numbers that say what it is of. Pictures of alike
// things get alike numbers, so the same numbers tell shiny from dull and carry her taste.
// It runs on the phone. Nothing is sent anywhere.
(function (global) {
  'use strict';

  const SIDE = 224;
  const MEAN = [0.48145466, 0.4578275, 0.40821073];
  const SPREAD = [0.26862954, 0.26130258, 0.27577711];
  const FOOD_AMONG_DULL = 2;   // "food" is the third of the dull words
  const SHARPNESS = 100;       // how the model itself weighs likeness to words
  const CROWD = 7;             // "many children" counts as this many
  const CROWD_DOUBT = 1;       // and has to beat one or two by this much
  let run = null;
  let words = null;

  const floats = (base64) => {
    const raw = atob(base64), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Float32Array(bytes.buffer);
  };

  // model = async (Float32Array 1x3x224x224) => Float32Array(512); shinyWords = MagpieShinyWords
  function use(model, shinyWords) {
    run = model;
    words = { size: shinyWords.size };
    for (const kind of ['shiny', 'dull', 'food', 'child', 'grown', 'count']) words[kind] = floats(shinyWords[kind] || '');
  }

  // Any picture, squeezed to the square the model wants
  function input(img) {
    const { width: w, height: h, data } = img, n = SIDE * SIDE, out = new Float32Array(n * 3);
    for (let y = 0; y < SIDE; y++) {
      const sy = Math.max(0, Math.min(h - 1, ((y + 0.5) * h) / SIDE - 0.5)), y0 = Math.floor(sy), y1 = Math.min(h - 1, y0 + 1), fy = sy - y0;
      for (let x = 0; x < SIDE; x++) {
        const sx = Math.max(0, Math.min(w - 1, ((x + 0.5) * w) / SIDE - 0.5)), x0 = Math.floor(sx), x1 = Math.min(w - 1, x0 + 1), fx = sx - x0;
        const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, d = (y1 * w + x1) * 4;
        for (let k = 0; k < 3; k++) {
          const v = (data[a + k] * (1 - fx) + data[b + k] * fx) * (1 - fy) + (data[c + k] * (1 - fx) + data[d + k] * fx) * fy;
          out[n * k + y * SIDE + x] = (v / 255 - MEAN[k]) / SPREAD[k];
        }
      }
    }
    return out;
  }

  // How far a picture is towards the shiny words (above 0) or the dull ones (below 0)
  function shininess(v) { return Math.log(side(words.shiny, v) / side(words.dull, v)); }

  // The same for something to eat, against everything else. Above 1 is food.
  function tastiness(v) { return Math.log(side(words.food, v) / (side(words.shiny, v) + side(words.dull, v, FOOD_AMONG_DULL))); }

  // And for a child, against grown-ups and everything else. Above 1 is a child, or somebody not much older.
  function childishness(v) { return Math.log(side(words.child, v) / (side(words.grown, v) + side(words.shiny, v) + side(words.dull, v) + side(words.food, v))); }

  // About how many children, in a picture that has any: from 1 up to CROWD. She tells one from two from a crowd, no finer.
  function headcount(v) {
    if (!words.count.length) return 1;
    const [one, two, many] = [0, 1, 2].map((k) => side(words.count.subarray(k * words.size, (k + 1) * words.size), v)), crowd = many / Math.exp(CROWD_DOUBT);
    return Math.max(1, Math.round((one + 2 * two + CROWD * crowd) / (one + two + crowd)));
  }

  function side(list, v, except = -1) {
    let sum = 0;
    for (let i = 0; i < list.length; i += words.size) {
      if (i === except * words.size) continue;
      let dot = 0;
      for (let j = 0; j < words.size; j++) dot += list[i + j] * v[j];
      sum += Math.exp(SHARPNESS * dot);
    }
    return sum;
  }

  // A picture as she sees it: { s: how shiny, v: what it is of }
  async function see(img) {
    const raw = await run(input(img));
    let len = 0;
    for (const x of raw) len += x * x;
    len = Math.sqrt(len) || 1;
    const v = Float32Array.from(raw, (x) => x / len);
    return { s: Math.round(shininess(v) * 100) / 100, v };
  }

  global.MagpieBrain = { use, input, see, tastiness, childishness, headcount, ready: () => Boolean(run), SIDE };
})(typeof window !== 'undefined' ? window : globalThis);
