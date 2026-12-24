# What the perched magpie sees with

These files go into the Android app only (`android/build-apk.sh` copies them next to the web app). The website works without them. They run on the phone and nothing is sent anywhere.

| File | What it is | From |
| --- | --- | --- |
| `eye.onnx` | Image half of TinyCLIP ViT-8M/16 Text-3M YFCC15M, 8-bit | [onnx-community](https://huggingface.co/onnx-community/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M-ONNX), converted from [wkcn](https://huggingface.co/wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M). MIT |
| `ort.wasm.min.js`, `ort-wasm-simd-threaded.*` | onnxruntime-web 1.31.1, which runs the model | [npm](https://www.npmjs.com/package/onnxruntime-web/v/1.31.1). MIT |
| `shiny.js` | Shiny (and iridescent), dull, food, child and grown-up words, and one, two and many children, as the text half of the same model sees them. The words are listed at the top of the file | Made for Magpie |

How it fits together: `web/feed.js` finds the photos on the screen, `web/brain.js` turns a picture into 512 numbers, `web/taste.js` decides from those how much she wants it, and `web/perch.js` picks and cuts out the best thing. `PerchService.java` holds the bird, the screen and the flying.
