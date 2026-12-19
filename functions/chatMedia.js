const { createHash } = require('node:crypto');
const { HttpsError } = require('firebase-functions/v2/https');

const maxBytes = 5 * 1024 * 1024;
const maxDurationMs = 120_000;
const invalidMedia = () => new HttpsError('invalid-argument', 'Use a JPEG or PNG photo, or an AAC/M4A voice message up to two minutes. Photos must be under 500 KB. Voice limit is 5 MB.');

function boxes(bytes, start, end) {
  const result = [];
  while (start + 8 <= end) {
    let size = bytes.readUInt32BE(start);
    let header = 8;
    if (size === 1) {
      header = 16;
      if (start + header > end) throw invalidMedia();
      size = Number(bytes.readBigUInt64BE(start + 8));
    } else if (size === 0) size = end - start;
    if (size < header || start + size > end) throw invalidMedia();
    result.push({ name: bytes.toString('ascii', start + 4, start + 8), start: start + header, end: start + size });
    start += size;
  }
  if (start !== end) throw invalidMedia();
  return result;
}

function mediaTime(bytes, header) {
  if (!header) throw invalidMedia();
  const version = bytes[header.start];
  const offset = header.start + (version === 1 ? 20 : 12);
  if ((version !== 0 && version !== 1) || header.end < offset + (version === 1 ? 12 : 8)) throw invalidMedia();
  const scale = bytes.readUInt32BE(offset);
  const ticks = version === 1 ? Number(bytes.readBigUInt64BE(offset + 4)) : bytes.readUInt32BE(offset + 4);
  return { scale, ticks };
}

function voiceDuration(bytes) {
  const root = boxes(bytes, 0, bytes.length);
  const movie = root.find(box => box.name === 'moov');
  if (root[0]?.name !== 'ftyp' || !movie || !root.some(box => box.name === 'mdat' && box.end > box.start)) throw invalidMedia();
  const children = box => boxes(bytes, box.start, box.end);
  const movieParts = children(movie);
  const header = movieParts.find(box => box.name === 'mvhd');
  const tracks = movieParts.filter(box => box.name === 'trak');
  if (!header || tracks.length !== 1) throw invalidMedia();
  const media = children(tracks[0]).find(box => box.name === 'mdia');
  if (!media) throw invalidMedia();
  const mediaParts = children(media);
  const handler = mediaParts.find(box => box.name === 'hdlr');
  const info = mediaParts.find(box => box.name === 'minf');
  const table = info && children(info).find(box => box.name === 'stbl');
  const sampleTable = table ? children(table) : [];
  const format = sampleTable.find(box => box.name === 'stsd');
  const timing = sampleTable.find(box => box.name === 'stts');
  if (!handler || handler.end < handler.start + 12 || bytes.toString('ascii', handler.start + 8, handler.start + 12) !== 'soun' ||
      !format || format.end < format.start + 16 || bytes.readUInt32BE(format.start + 4) !== 1 ||
      bytes.toString('ascii', format.start + 12, format.start + 16) !== 'mp4a' || !timing || timing.end < timing.start + 8) {
    throw invalidMedia();
  }
  const movieTime = mediaTime(bytes, header);
  const trackTime = mediaTime(bytes, mediaParts.find(box => box.name === 'mdhd'));
  const entries = bytes.readUInt32BE(timing.start + 4);
  if (timing.start + 8 + entries * 8 !== timing.end) throw invalidMedia();
  let sampleTicks = 0;
  for (let offset = timing.start + 8; offset < timing.end; offset += 8) {
    sampleTicks += bytes.readUInt32BE(offset) * bytes.readUInt32BE(offset + 4);
  }
  const durationMs = Math.ceil(Math.max(movieTime.ticks * 1000 / movieTime.scale,
    Math.max(trackTime.ticks, sampleTicks) * 1000 / trackTime.scale));
  if (!Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > maxDurationMs) throw invalidMedia();
  return durationMs;
}

function decodeAttachment(input) {
  const limit = input?.kind === 'photo' ? 499_999 : maxBytes;
  if (!input || !['photo', 'voice'].includes(input.kind) || typeof input.data !== 'string' ||
      input.data.length > Math.ceil(limit / 3) * 4 || input.data.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(input.data) || Object.keys(input).some(key => !['kind', 'data'].includes(key))) {
    throw invalidMedia();
  }
  const bytes = Buffer.from(input.data, 'base64');
  if (!bytes.length || bytes.length > limit) throw invalidMedia();
  const metadata = { kind: input.kind, size: bytes.length, key: createHash('sha256').update(bytes).digest('hex') };
  if (input.kind === 'voice') {
    return { bytes, metadata: { ...metadata, contentType: 'audio/mp4', durationMs: voiceDuration(bytes) } };
  }
  if (bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND') {
    return { bytes, metadata: { ...metadata, contentType: 'image/png' } };
  }
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
      bytes.at(-2) === 255 && bytes.at(-1) === 217) {
    return { bytes, metadata: { ...metadata, contentType: 'image/jpeg' } };
  }
  throw invalidMedia();
}

function mediaFile(storage, companyId, kind, roomId, messageId, key) {
  return storage.bucket().file(`chatMedia/${encodeURIComponent(companyId)}/${kind}/${roomId}/${messageId}-${key}`);
}

async function saveMedia(file, uid, bytes, metadata) {
  try {
    await file.save(bytes, {
      resumable: false,
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: metadata.contentType, cacheControl: 'private, no-store', metadata: { senderUid: uid } },
    });
  } catch (error) {
    if (Number(error.code) !== 412) throw error;
    const [saved] = await file.getMetadata();
    if (saved.metadata?.senderUid !== uid || saved.contentType !== metadata.contentType || Number(saved.size) !== metadata.size) {
      throw new HttpsError('failed-precondition', 'This attachment could not be verified.');
    }
  }
}

module.exports = { decodeAttachment, mediaFile, saveMedia };
