const { HttpsError } = require('firebase-functions/v2/https');

// Keep previews outside the index-key prefix used to recover interrupted originals.
function thumbnailPath(parent) {
  const parts = /^(visitPhotos\/[^/]+\/[^/]+\/[A-Za-z0-9]{20}\/)([0-3]-[a-f0-9]{64})$/.exec(parent);
  return parts && parts[1] + 'thumbs/' + parts[2] + '.jpg';
}

// Expo emits JPEG. Check the frame dimensions without decoding untrusted pixels.
function decodeThumbnail(data) {
  const invalid = () => new HttpsError('invalid-argument', 'Invalid visit thumbnail. Prepare the photo again.');
  if (typeof data !== 'string' || data.length > 53336 || data.length % 4 ||
      !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data)) throw invalid();
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > 40000 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw invalid();
  for (let i = 2; i + 4 <= bytes.length && bytes[i] === 255;) {
    const marker = bytes[i + 1], length = bytes.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length > bytes.length || marker === 0xda) break;
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 11) break;
      const height = bytes.readUInt16BE(i + 5), width = bytes.readUInt16BE(i + 7);
      if (height && width && Math.max(width, height) <= 320) return bytes;
      break;
    }
    i += 2 + length;
  }
  throw invalid();
}

async function removeVisitThumbnail(bucket, parent) {
  const path = thumbnailPath(parent);
  if (!path) return;
  const preview = bucket.file(path);
  try {
    const [metadata] = await preview.getMetadata();
    // A delayed event must not remove a replacement upload.
    if ((await bucket.file(parent).exists())[0]) return;
    await preview.delete({ ifGenerationMatch: metadata.generation });
  } catch (error) {
    if (![404, 412].includes(Number(error.code))) throw error;
  }
}

module.exports = { thumbnailPath, decodeThumbnail, removeVisitThumbnail };
