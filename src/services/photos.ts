import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

export const photoLimit = 500_000; // exclusive, before base64 transport
const reviewWarning = 'Cannot keep enough detail under 500 KB. Choose Crop from gallery or retake a closer photo.';

// Only callers holding an app-generated file may remove it. Never delete picker inputs.
export function removePhoto(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch { /* Best-effort cleanup after confirmation or cancellation. */ }
}

export async function optimizePhoto(uri: string): Promise<string> {
  // Lazy load so older development clients can still open existing messages.
  let native: typeof import('expo-image-manipulator');
  try {
    native = require('expo-image-manipulator');
  } catch {
    throw new Error('Install the updated FieldTrack Android build to prepare photos.');
  }
  // Android decodes with orientation and bounds applied. Encoding a fresh bitmap
  // drops source metadata. Never recompress a previous lossy JPEG attempt.
  for (const edge of [1920, 1664, 1440, 1280]) {
    const context = native.ImageManipulator.manipulate(uri, { maxWidth: edge, maxHeight: edge });
    try {
      const image = await context.renderAsync();
      try {
        for (const quality of [93, 88, 83, 78, 73]) {
          const output = await image.saveAsync({ format: native.SaveFormat.JPEG, compress: quality / 100 });
          const size = new File(output.uri).size;
          if (size > 0 && size < photoLimit) return output.uri;
          removePhoto(output.uri);
          if (!size) throw new Error('Could not save the photo. Check device storage and try again.');
          // Very large results cannot fit by stepping down a single quality level.
          if (size > photoLimit * 2 && quality <= 83) break;
        }
      } finally { image.release(); }
    } finally { context.release(); }
  }
  throw new Error(reviewWarning);
}

export async function pickPhoto(camera: boolean, crop = false) {
  if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    throw new Error('Allow camera access to take a photo.');
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, exif: false, allowsEditing: crop };
  const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  return result.canceled ? null : optimizePhoto(result.assets[0].uri);
}

function checkedPhoto(uri: string) {
  const file = new File(uri);
  if (!file.exists || !file.size) throw new Error('Photo unavailable. Retake or select the photo again.');
  if (file.size >= photoLimit) throw new Error(reviewWarning);
  return file;
}

export async function persistPhoto(uri: string, name: string) {
  const source = checkedPhoto(uri);
  const target = new File(Paths.document, `fieldtrack-${name}.jpg`);
  try {
    await source.copy(target);
    if (target.size !== source.size) throw new Error('Photo copy incomplete. Check device storage.');
    return target.uri;
  } catch (error) {
    removePhoto(target.uri);
    throw error;
  }
}

export async function photoData(uri: string) {
  const file = checkedPhoto(uri);
  const size = file.size;
  const data = await file.base64();
  const bytes = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
  if (!data.startsWith('/9j/') || bytes !== size || bytes >= photoLimit) {
    throw new Error('Invalid optimized photo. Retake or select the photo again.');
  }
  return data;
}

// Use the exact reviewed, orientation-normalized JPEG. Always release the
// temporary derivatives, including failed attempts. No picker file is touched.
export async function visitThumbnailData(uri: string) {
  const native: typeof import('expo-image-manipulator') = require('expo-image-manipulator');
  for (const edge of [320, 240]) {
    const context = native.ImageManipulator.manipulate(uri, { maxWidth: edge, maxHeight: edge });
    try {
      const image = await context.renderAsync();
      try {
        for (const compress of [0.86, 0.72, 0.55]) {
          const output = await image.saveAsync({ format: native.SaveFormat.JPEG, compress });
          try {
            if (new File(output.uri).size <= 40_000) return await photoData(output.uri);
          } finally { removePhoto(output.uri); }
        }
      } finally { image.release(); }
    } finally { context.release(); }
  }
  throw new Error('Could not prepare a small photo preview. Retry this visit.');
}
