import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const page = process.argv[2] ? pathToFileURL(process.argv[2]) : new URL("../site/index.html", import.meta.url);
const output = process.env.SOUNDINGS_QA_DIR;
const root = await mkdtemp(join(tmpdir(), "soundings-browser-"));
const chrome = process.env.CHROME_BIN ??
  join(homedir(), "Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const child = spawn(chrome, ["--headless", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
  `--user-data-dir=${root}`, "--disable-gpu", "about:blank"], { stdio: "ignore" });
const stopped = new Promise((resolve) => { child.once("exit", resolve); child.once("error", resolve); });
let socket;

async function until(check, label) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      if (!/execution context was destroyed|cannot find context/i.test(error.message)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 45));
  }
  throw new Error("Timed out waiting for " + label);
}

try {
  const port = await until(async () => {
    try {
      return Number((await readFile(join(root, "DevToolsActivePort"), "utf8")).split("\n")[0]);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }, "the browser");
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(tabs.find((tab) => tab.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const pending = new Map(), errors = [], network = new Set();
  let sequence = 0;
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const completion = pending.get(message.id);
      if (!completion) return;
      pending.delete(message.id);
      clearTimeout(completion.timer);
      if (message.error) completion.reject(new Error(message.error.message));
      else completion.resolve(message.result);
    } else if (message.method === "Runtime.exceptionThrown") {
      errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    } else if (message.method === "Network.requestWillBeSent") {
      const url = new URL(message.params.request.url);
      if (url.protocol === "https:" || url.protocol === "http:") network.add(url.origin);
    }
  });
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("Timeout calling " + method)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  async function evaluate(expression) {
    const reply = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
  const image = async (name, data) => {
    if (output) await writeFile(join(output, name), Buffer.from(data, "base64"), { mode: 0o600 });
  };
  const screenshot = async (name) => {
    if (output) await image(name, (await command("Page.captureScreenshot", { format: "png" })).data);
  };
  const view = (width, height, mobile) => command("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 1, mobile,
  });
  const capturedState = () => evaluate(`(() => ({
    key: document.querySelector('#full-seed')?.textContent,
    signature: document.querySelector('#signature')?.textContent,
    samples: document.querySelector('#samples')?.textContent,
    form: document.querySelector('#form')?.textContent,
    pigment: document.querySelector('#pigment')?.textContent,
    layout: innerWidth === document.documentElement?.scrollWidth,
  }))()`);
  const paint = () => evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  await command("Runtime.enable");
  await command("Page.enable");
  await command("Network.enable");
  await view(1440, 1050, false);
  await command("Page.navigate", { url: page.href });
  const first = await until(async () => { const state = await capturedState(); return state.signature && state; }, "the field");
  assert.equal(first.signature, "7C23A100");
  assert.equal(first.samples, "16,641");
  assert.ok(first.layout);
  await paint();
  await screenshot("desktop.png");

  await evaluate(`(() => {
    HTMLAnchorElement.prototype.click = function () { window.savedPrint = this.href; };
    document.getElementById('save').click();
    document.querySelector('[data-stage="0"]').click();
  })()`);
  const savedPrint = await evaluate("window.savedPrint");
  assert.ok(savedPrint.startsWith("data:image/png;base64,"));
  await image("master-print.png", savedPrint.split(",")[1]);
  assert.equal(await evaluate("document.querySelector('#stage-title').textContent"), "The sounding grid");
  await evaluate("document.querySelector('[data-stage=\"1\"]').click()");
  assert.equal(await evaluate("document.querySelector('#stage-title').textContent"), "The cut plate");
  await screenshot("cut.png");
  await evaluate(`(() => {
    document.getElementById('advance').click();
    const tide = document.getElementById('tide');
    tide.value = 91;
    tide.dispatchEvent(new Event('input', { bubbles:true }));
    const section = document.getElementById('transect');
    section.value = 120;
    section.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.notEqual((await capturedState()).signature, first.signature);
  await evaluate(`(async () => {
    const original = await (await fetch(window.savedPrint)).blob();
    const transfer = new DataTransfer();
    transfer.items.add(new File([original], 'soundings-original.png', { type:'image/png' }));
    const input = document.getElementById('read-print');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles:true }));
  })()`);
  await until(() => evaluate("document.getElementById('notice').value.includes('recovered')"), "PNG readback");
  assert.equal((await capturedState()).signature, first.signature);
  assert.equal(await evaluate("document.location.hash"), "#" + first.key + "-44-71");
  await paint();
  const recoveredPrint = await evaluate("document.getElementById('chart').toDataURL('image/png')");
  assert.equal(digest(recoveredPrint), digest(savedPrint));

  const sample = await evaluate(`(() => {
    const tile = 300, gap = 14, labels = 29;
    const sheet = document.createElement('canvas');
    sheet.width = 2 * tile + 3 * gap; sheet.height = 2 * (tile + labels) + 3 * gap;
    const pen = sheet.getContext('2d');
    pen.fillStyle = '#111715'; pen.fillRect(0,0,sheet.width,sheet.height);
    const found = new Set();
    for (let index = 0; index < 40 && found.size < 4; index++) {
      const candidate = expandSeed(index);
      const reading = survey(candidate);
      if (found.has(reading.form)) continue;
      const cell = found.size;
      found.add(reading.form);
      seed = candidate; stage = 2; rebuild(reading); draw();
      const x = gap + cell % 2 * (tile+gap), y = gap + Math.floor(cell/2) * (tile+labels+gap);
      pen.drawImage(document.getElementById('chart'),x,y,tile,tile);
      pen.fillStyle = '#eee7d7'; pen.font = '15px monospace';
      pen.fillText(reading.form + ' · ' + reading.fingerprint.toUpperCase(),x,y+tile+20);
    }
    return { forms:[...found], png:sheet.toDataURL().split(',')[1] };
  })()`);
  assert.equal(sample.forms.length, 4);
  await image("edition-study.png", sample.png);

  const phone = new URL(page);
  phone.searchParams.set("view", "phone");
  phone.hash = first.key + "-44-71";
  await view(390, 844, true);
  await command("Page.navigate", { url: phone.href });
  await until(async () => {
    const state = await capturedState();
    return state.signature === first.signature && state.layout;
  }, "the phone edition");
  await paint();
  await screenshot("mobile.png");
  assert.deepEqual(errors, []);
  assert.deepEqual([...network], []);
  console.log(JSON.stringify({
    sourceSha256: digest(await readFile(page)), first, mobile: { width: 390 },
    printRoundTrip: "same seed, tide, transect and PNG bytes",
    formsRendered: sample.forms, externalRequests: network.size,
  }));
} finally {
  socket?.close();
  child.kill("SIGTERM");
  await stopped;
  await rm(root, { recursive: true, force: true });
}
