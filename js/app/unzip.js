// app/unzip.js — minimal ZIP archive reader (no dependencies, works offline)
// Supports the format data.binance.vision produces: standard ZIPs with DEFLATE (method 8) or STORE (0).
// Uses the platform's DecompressionStream (Chrome/Edge 80+, Firefox 113+, Safari 16.4+).
// APP-layer module — safe to import from Node tests (all APIs used are global there too).

export function unzipListEntries(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // Locate End Of Central Directory by scanning its max possible offset from the tail
  const scanStart = Math.max(0, bytes.length - 65536 - 22);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= scanStart; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('Not a ZIP file (end of central directory not found)');
  const entryCount = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff) throw new Error('ZIP64 archives are not supported — download the CSVs individually');
  const textDecoder = new TextDecoder('utf-8');
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('Corrupt ZIP: bad central-directory entry signature');
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const uncompSize = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = textDecoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    // Recompute the data offset from the LOCAL header (extra field lengths can differ there)
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    entries.push({ name, method, compSize, uncompSize, dataStart });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

export async function unzipEntryText(buffer, entry) {
  const bytes = new Uint8Array(buffer);
  const chunk = bytes.subarray(entry.dataStart, entry.dataStart + entry.compSize);
  if (entry.method === 0) return new TextDecoder('utf-8').decode(chunk); // STORE
  if (entry.method === 8) { // DEFLATE (raw, no zlib wrapper)
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([chunk]).stream().pipeThrough(ds);
    return await new Response(stream).text();
  }
  throw new Error(`Unsupported compression method ${entry.method} in "${entry.name}"`);
}

// Read every *.csv entry from a ZIP File/Blob. Returns [{name, text}].
export async function readZipCsvs(file) {
  const buffer = await file.arrayBuffer();
  return readZipArrayBuffer(buffer);
}

// Same, but from a raw ArrayBuffer (used by the in-app archive downloader).
export async function readZipArrayBuffer(buffer) {
  const entries = unzipListEntries(buffer);
  const out = [];
  for (const e of entries) {
    if (e.name.endsWith('/')) continue;             // directory entries
    if (!/\.csv$/i.test(e.name)) continue;          // skip non-CSV payloads
    out.push({ name: e.name, text: await unzipEntryText(buffer, e) });
  }
  return out;
}
