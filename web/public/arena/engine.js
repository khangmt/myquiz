// Loads the Rust engine (arena.wasm) and wraps it: catalog(rev), pack(rev, text), shop(args), battle(setup). JSON in,
// objects out. `rev` is a skill pack: 0 = the built-in skills, 1… = the ones published in the skill workshop.
let W = null;
const enc = new TextEncoder(), dec = new TextDecoder();
function read(ptr) {
  const out = dec.decode(new Uint8Array(W.memory.buffer, ptr, W.out_len()));
  const v = JSON.parse(out); if (v && v.error) throw new Error(v.error); return v;
}
// the text's place in the engine's memory: [pointer, length]
function put(text) { const b = enc.encode(text), p = W.alloc(b.length); new Uint8Array(W.memory.buffer, p, b.length).set(b); return [p, b.length]; }
const call = (fn, arg) => read(W[fn](...put(JSON.stringify(arg))));
export async function loadEngine(src = 'arena.wasm') {
  const bytes = typeof src === 'string' && typeof fetch === 'function' && !src.startsWith('/') ? await (await fetch(src)).arrayBuffer() : src;
  const { instance } = await WebAssembly.instantiate(bytes, {});
  W = instance.exports; W.init();
  return { catalog: (rev = 0) => read(W.catalog(rev)), pack: (rev, text) => read(W.pack(rev, ...put(text))), shop: a => call('shop', a), battle: s => call('battle', s) };
}
