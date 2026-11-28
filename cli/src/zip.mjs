// A small zip reader on top of zlib, so installing works on every OS without a system `unzip`.
// It reads the stored and deflate entries that `zip -r` in the release workflow writes.
// ZIP64, encryption and multi disk archives are rejected.
import { inflateRawSync } from 'node:zlib';

import { CliError } from './errors.mjs';

/** @typedef {{ path: string, data: Buffer }} ZipFile */

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/**
 * @param {Uint8Array} data
 * @returns {number}
 */
export function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** @param {string} reason */
const invalid = (reason) => new CliError(`Invalid zip archive: ${reason}.`);

/**
 * Turns an entry name into a safe relative path, or throws if it would escape the target folder.
 * @param {string} name
 * @returns {string}
 */
function safeEntryPath(name) {
  if (name.includes('\\') || name.includes('\0')) throw invalid(`unsafe entry name "${name}"`);
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) throw invalid(`absolute entry path "${name}"`);
  const parts = name.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.some((part) => part === '..')) throw invalid(`entry "${name}" points outside the archive`);
  if (parts.length === 0) throw invalid(`empty entry name "${name}"`);
  return parts.join('/');
}

/**
 * Reads every file of a zip archive into memory. Directory entries are skipped.
 * @param {Uint8Array} archive
 * @returns {ZipFile[]}
 */
export function readZip(archive) {
  const buffer = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
  // The end of central directory record is at least 22 bytes and may be followed by a comment of up to 64 KiB
  const minimum = Math.max(0, buffer.length - 22 - 0xffff);
  let end = -1;
  for (let offset = buffer.length - 22; offset >= minimum; offset--) {
    if (buffer.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw invalid('end of central directory not found');
  if (buffer.readUInt16LE(end + 4) !== 0 || buffer.readUInt16LE(end + 6) !== 0) throw invalid('multi disk archives are not supported');

  const count = buffer.readUInt16LE(end + 10);
  const directoryOffset = buffer.readUInt32LE(end + 16);
  if (count === 0xffff || directoryOffset === 0xffffffff) throw invalid('ZIP64 archives are not supported');

  /** @type {ZipFile[]} */
  const files = [];
  let offset = directoryOffset;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL_DIRECTORY_ENTRY) throw invalid('corrupt central directory');
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const expectedCrc = buffer.readUInt32LE(offset + 16);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith('/')) {
      safeEntryPath(name);
      continue;
    }
    if (flags & 0x1) throw invalid(`entry "${name}" is encrypted`);
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) throw invalid('ZIP64 archives are not supported');
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_FILE_HEADER)
      throw invalid(`corrupt local header for "${name}"`);

    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    if (raw.length !== compressedSize) throw invalid(`entry "${name}" is truncated`);

    /** @type {Buffer} */
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw invalid(`entry "${name}" uses unsupported compression method ${method}`);

    if (data.length !== size || crc32(data) !== expectedCrc) throw invalid(`entry "${name}" failed its checksum`);
    files.push({ path: safeEntryPath(name), data });
  }
  return files;
}
