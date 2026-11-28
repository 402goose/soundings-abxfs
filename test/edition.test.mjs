import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext, Script } from "node:vm";

const page = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");
const [javascript] = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
const source = javascript.split("// survey:model")[1].split("// survey:render")[0];
const api = runInNewContext(source + ";({survey, expandSeed, encodePrint, decodePrint, tideDepth, saddleShift})");
const master = page.match(/fallbackKey = '([a-f0-9]{64})'/)[1];

test("the standalone edition and its master survey are reproducible", () => {
  assert.doesNotThrow(() => new Script(javascript));
  const a = api.survey(master), b = api.survey(master);
  assert.equal(a.fingerprint, "7c23a100");
  assert.equal(a.samples.length, 16641);
  assert.deepEqual(a.samples, b.samples);
  assert.equal(a.palette.name, b.palette.name);
  assert.ok(a.samples.every((depth) => depth >= -4096 && depth <= 4096));
});

test("all eight words of the 256-bit seed affect the field", () => {
  const fingerprint = api.survey(master).fingerprint;
  for (let part = 0; part < 8; part++) {
    const at = part * 8;
    const seed = master.slice(0, at) + (master[at] === "a" ? "b" : "a") + master.slice(at + 1);
    assert.notEqual(api.survey(seed).fingerprint, fingerprint);
  }
});

test("a fixed edition sample visits the four landforms and four inks", () => {
  const forms = new Set(), inks = new Set();
  const keys = new Set();
  for (let serial = 0; serial < 32; serial++) {
    const model = api.survey(api.expandSeed(serial));
    forms.add(model.form);
    inks.add(model.palette.name);
    keys.add(model.fingerprint);
  }
  assert.equal(forms.size, 4);
  assert.equal(inks.size, 4);
  assert.equal(keys.size, 32);
});

test("the bilinear decision distinguishes opposite connections at a saddle", () => {
  assert.equal(api.saddleShift([5,-1,5,-1],0), false);
  assert.equal(api.saddleShift([1,-5,1,-5],0), true);
  assert.equal(api.saddleShift([1,-1,1,-1],0), false);
  assert.ok(api.tideDepth(0) < api.tideDepth(50) && api.tideDepth(50) < api.tideDepth(100));
});

test("a print's 44-byte record restores its controls and detects a changed bit", () => {
  const field = api.survey(master);
  const original = api.encodePrint(master, 100, 128, field.fingerprint);
  assert.equal(original.length, 44);
  const recovered = api.decodePrint(original);
  assert.equal(recovered.seed, master);
  assert.equal(recovered.tide, 100);
  assert.equal(recovered.transect, 128);
  assert.equal(recovered.sampleFingerprint, field.fingerprint);
  for (const byte of [0, 8, 36, 38, 43]) {
    const damaged = original.slice();
    damaged[byte] ^= 1;
    assert.throws(() => api.decodePrint(damaged));
  }
});
