# Soundings

Soundings is a sea in three impressions. A seed lays down a field of depths, the field is cut into contour lines, and the slope takes pigment. Pull a different tide across the surface or take a transect to see how the line corresponds to a cross-section of the very same samples.

The finished print carries its own making instructions in the punched margin. Save the PNG, make another seabed, then choose **Read a print** and give the gallery that PNG. It extracts the seed, tide and transect, checks the record and rebuilds the original sounding. The track at the top of the image is the part the decoder reads.

## Run and replay

Open `site/index.html` in a current browser. The entire instrument, including drawing and PNG reading, is in that one file. The location fragment preserves a 64-character hex seed, tide and transect. **Replay the making** steps through survey, cut and print. The three buttons also let you move between them at your own pace. Click the map or focus it and use the vertical arrow keys to reposition the transect.

```sh
node --test test/edition.test.mjs
python3 -m http.server --directory site 8080
```

The model turns a 256-bit seed into a 129 × 129 grid of quantized depths. Four topologies and four inks share the same instrument. Bilinear saddle decisions keep the cuts coherent at ambiguous grid cells. The grid drives the contour paths, directionally shaded relief and the lower section. The metres in the viewer are a fictional print scale.

## The punched margin

| Bytes | Meaning |
| --- | --- |
| 0–3 | Edition tag `SND3` |
| 4–35 | The original 32-byte seed |
| 36 | Tide from 0 to 100 |
| 37 | Transect from 0 to 128 |
| 38–41 | Big-endian fingerprint of the quantized field |
| 42–43 | Big-endian CRC-16/CCITT-FALSE over bytes 0–41 |

The 44 bytes are printed most significant bit first in two rows of 176 cells. In the original 960 × 980 PNG, the first cell is at (206, 72), the horizontal pitch is four pixels, and the vertical pitch is five pixels. The reader samples one pixel inside each cell. It regenerates the field and compares its fingerprint before applying the recovered settings. The CRC detects damage to the record. **Save survey record** exports those settings and the deterministic traits as JSON.

## Files and preservation

- `site/index.html` is the dependency-free ABX FS upload and runnable archive.
- `test/edition.test.mjs` checks the model extracted from that exact file.
- `test/browser.mjs` checks that Chromium can read back a saved print and render identical PNG bytes. Run `CHROME_BIN=/path/to/chromium node test/browser.mjs` with Node 22 or newer.
- [Research notes](RESEARCH.md) trace the design decisions and external references.

The project is designed to publish the instrument as a single ABX FS file within a directory root. The ABX FS root addresses the uploaded bytes. Each printable sounding carries its own parameters and field fingerprint. Artwork and code for this edition are original. [ABX FS storage and presentation](https://docs.abx.io/docs/using-abx/guides/utilities)
