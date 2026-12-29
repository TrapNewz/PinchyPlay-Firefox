"use strict";

/** Loads the Rust engine and gives its functions plain JavaScript shapes. */
async function loadEngine() {
  const file = await fetch(browser.runtime.getURL("engine.wasm"));
  const { instance } = await WebAssembly.instantiate(await file.arrayBuffer());
  const wasm = instance.exports;

  const send = (bytes) => {
    // input() can move the memory, so look at the buffer only afterwards.
    const at = wasm.input(bytes.length);
    new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
  };
  const text = (value) => send(new TextEncoder().encode(value));
  const answer = (length) =>
    new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, wasm.output(), length));

  return {
    settings: (saved) => (text(JSON.stringify(saved)), JSON.parse(answer(wasm.settings()))),
    stylesheet: (settings) => (text(JSON.stringify(settings)), answer(wasm.stylesheet())),
    popup: (settings) => (text(JSON.stringify(settings)), JSON.parse(answer(wasm.popup()))),
    /** YouTube's color variables, as [name, dark, light]. Gives back the ones to save. */
    learn: (variables) => (text(JSON.stringify(variables)), JSON.parse(answer(wasm.learn()))),
    pick: (list, trusted) => (text(list), answer(wasm.pick(trusted ? 1 : 0))),
    block: (rules) => (text(rules), JSON.parse(answer(wasm.block()))),
    /** What the filters say about a request, in the words of webRequest. */
    check: (url, page, type, method) => {
      text(`${url}\n${page}\n${type}\n${method}`);
      const verdict = wasm.check();
      if (verdict === 0) return undefined;
      return verdict === 1 ? { cancel: true } : { redirectUrl: answer(wasm.length()) };
    },
    isReport: (url) => (text(url), wasm.verdict() === 1),
    smallThumbnail: (url) => (text(url), answer(wasm.thumbnail())),
    seed: (pixels) => (send(pixels), `#${wasm.seed().toString(16).padStart(6, "0")}`),
  };
}
