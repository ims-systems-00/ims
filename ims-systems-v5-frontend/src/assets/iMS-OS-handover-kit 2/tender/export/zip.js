// Minimal ZIP reader/writer for .docx and .xlsx (both are ZIP files of XML). No dependencies.
// readZip needs an inflateRaw(Uint8Array) -> Promise<Uint8Array>: Node passes zlib.inflateRawSync, browsers use
// DecompressionStream('deflate-raw') (inflateRawBrowser below). writeZip stores files uncompressed, which Word,
// Excel, LibreOffice and every portal accept; pass deflateRaw to compress.
const te = new TextEncoder(), td = new TextDecoder();
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

export async function inflateRawBrowser(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function readZip(bytes, inflateRaw = inflateRawBrowser) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Not a zip file');
  const count = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true); const files = {};
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Bad zip directory');
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = td.decode(b.subarray(p + 46, p + 46 + nlen)); p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    const lstart = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true); const data = b.subarray(lstart, lstart + csize);
    files[name] = method === 0 ? data.slice() : method === 8 ? await inflateRaw(data) : (() => { throw new Error('Unsupported zip method ' + method); })();
  }
  return files;
}

export async function writeZip(files, deflateRaw = null) {
  const parts = [], central = []; let off = 0;
  // [Content_Types].xml first: some readers expect it at the start of an OOXML package
  const names = Object.keys(files).sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0));
  for (const name of names) {
    const raw = typeof files[name] === 'string' ? te.encode(files[name]) : files[name]; const nb = te.encode(name);
    const comp = deflateRaw ? await deflateRaw(raw) : raw; const method = deflateRaw ? 8 : 0; const crc = crc32(raw);
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true);
    h.setUint16(12, 0x5a21, true); h.setUint32(14, crc, true); h.setUint32(18, comp.length, true); h.setUint32(22, raw.length, true); h.setUint16(26, nb.length, true);
    parts.push(new Uint8Array(h.buffer), nb, comp);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, method, true);
    c.setUint16(14, 0x5a21, true); c.setUint32(16, crc, true); c.setUint32(20, comp.length, true); c.setUint32(24, raw.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nb); off += 30 + nb.length + comp.length;
  }
  const csize = central.reduce((s, x) => s + x.length, 0);
  const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, names.length, true); end.setUint16(10, names.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)]; const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0)); let o = 0;
  for (const x of all) { out.set(x, o); o += x.length; }
  return out;
}
export const text = u8 => (typeof u8 === 'string' ? u8 : td.decode(u8));
