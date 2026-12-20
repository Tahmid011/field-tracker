import { File, Paths } from 'expo-file-system';
import { emulatorHost, firebase, firebaseProjectId, functionsEmulatorPort, functionsRegion, isEmulator } from '../config/firebase';
import type { LocalChatAttachment } from '../types/chat';
import { optimizePhoto, persistPhoto, photoData, pickPhoto, removePhoto } from './photos';

const maxVoiceBytes = 5 * 1024 * 1024;

export const maxVoiceDurationMs = 120_000;

export async function pickChatPhoto(camera: boolean, crop = false): Promise<LocalChatAttachment | null> {
  const uri = await pickPhoto(camera, crop);
  return uri ? { kind: 'photo', uri } : null;
}

// Before Phase 8G photo outboxes used .img. Keep their message IDs and
// replace the pointer only after the optimized file has been saved.
export async function upgradePendingPhoto(uri: string, id: string) {
  const preview = await optimizePhoto(uri);
  try { return await persistPhoto(preview, 'chat-' + id); }
  finally { removePhoto(preview); }
}

export function removeLocalChatFile(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Local cleanup does not affect a server-confirmed message.
  }
}

export async function persistChatAttachment(attachment: LocalChatAttachment, id: string): Promise<LocalChatAttachment> {
  if (attachment.kind === 'photo') return { ...attachment, uri: await persistPhoto(attachment.uri, 'chat-' + id) };
  const source = new File(attachment.uri);
  if (!source.exists) throw new Error('The selected file is unavailable. Choose or record it again.');
  if (source.size < 1 || source.size > maxVoiceBytes) throw new Error('Recordings must be 5 MB or smaller.');
  const destination = new File(Paths.document, `fieldtrack-chat-${id}.m4a`);
  await source.copy(destination);
  return { ...attachment, uri: destination.uri };
}

export async function encodeChatAttachment(attachment: LocalChatAttachment) {
  if (attachment.kind === 'photo') {
    if (attachment.uri.endsWith('.img')) throw new Error('Cannot optimize the saved photo. Reopen chat or discard this retry and choose a closer crop.');
    return photoData(attachment.uri);
  }
  const file = new File(attachment.uri);
  if (!file.exists || file.size < 1 || file.size > maxVoiceBytes) {
    throw new Error('The recording is unavailable or exceeds 5 MB.');
  }
  return file.base64();
}

export async function cacheChatMedia(id: string, data: string, contentType: string) {
  const extension = contentType === 'audio/mp4' ? 'm4a' : contentType === 'image/png' ? 'png' : 'jpg';
  const file = new File(Paths.cache, `fieldtrack-chat-${id}-${Date.now()}.${extension}`);
  file.create({ overwrite: true });
  try {
    await file.write(data, { encoding: 'base64' });
    return file.uri;
  } catch (error) {
    removeLocalChatFile(file.uri);
    throw error;
  }
}

export async function uploadChatMedia(uid: string, payload: object, progress: (fraction: number) => void,
  checkSession?: () => void): Promise<{ id: string }> {
  const user = firebase?.auth.currentUser;
  if (!user || user.uid !== uid) throw new Error('Sign in again to send this attachment.');
  const token = await user.getIdToken();
  checkSession?.();
  if (firebase?.auth.currentUser !== user) throw new Error('Sign in again to send this attachment.');
  const url = isEmulator
    ? `http://${emulatorHost}:${functionsEmulatorPort}/${firebaseProjectId}/${functionsRegion}/chat`
    : `https://${functionsRegion}-${firebaseProjectId}.cloudfunctions.net/chat`;
  // Use the Firebase callable wire format with XHR so React Native can report
  // progress for the authenticated request body.
  return new Promise((resolve, reject) => {
    const req = new XMLHttpRequest();
    req.open('POST', url);
    req.timeout = isEmulator ? 180_000 : 60_000;
    req.setRequestHeader('Content-Type', 'application/json');
    req.setRequestHeader('Authorization', `Bearer ${token}`);
    req.upload.onprogress = event => {
      if (event.lengthComputable && event.total > 0) progress(Math.min(1, event.loaded / event.total));
    };
    req.onerror = req.ontimeout = () => reject(new Error('Could not confirm the upload. Reconnect and retry this message.'));
    req.onload = () => {
      try {
        const body = JSON.parse(req.responseText);
        if (body.error) throw new Error(body.error.message || 'The attachment was rejected.');
        const result = body.result ?? body.data;
        if (req.status < 200 || req.status >= 300 || !result?.id) throw new Error('Could not confirm the upload. Retry this message.');
        resolve(result);
      } catch (error) {
        reject(error);
      }
    };
    req.send(JSON.stringify({ data: payload }));
  });
}
