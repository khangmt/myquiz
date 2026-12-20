// Loads the Rust engine (arena.wasm) and wraps it: catalog(), shop(args), battle(setup). JSON in, objects out.
let W = null;
const enc = new TextEncoder(), dec = new TextDecoder();
function call(fn, arg) {
  let ptr;
  if (arg !== undefined) { const b = enc.encode(JSON.stringify(arg)); const p = W.alloc(b.length); new Uint8Array(W.memory.buffer, p, b.length).set(b); ptr = W[fn](p, b.length); }
  else ptr = W[fn]();
  const out = dec.decode(new Uint8Array(W.memory.buffer, ptr, W.out_len()));
  const v = JSON.parse(out); if (v && v.error) throw new Error(v.error); return v;
}
export async function loadEngine(src = 'arena.wasm') {
  const bytes = typeof src === 'string' && typeof fetch === 'function' && !src.startsWith('/') ? await (await fetch(src)).arrayBuffer() : src;
  const { instance } = await WebAssembly.instantiate(bytes, {});
  W = instance.exports; W.init();
  return { catalog: () => call('catalog'), shop: a => call('shop', a), battle: s => call('battle', s) };
}
