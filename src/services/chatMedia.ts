import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { emulatorHost, firebase, firebaseProjectId, functionsEmulatorPort, functionsRegion, isEmulator } from '../config/firebase';
import type { LocalChatAttachment } from '../types/chat';
import { maxPhotoBytes, visitPhotoData } from './visits';

export const maxVoiceDurationMs = 120_000;

export async function pickChatPhoto(camera: boolean): Promise<LocalChatAttachment | null> {
  if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    throw new Error('Allow camera access to take a chat photo.');
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
  const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) return null;
  const { uri, fileSize } = result.assets[0];
  if ((fileSize ?? 0) > maxPhotoBytes) throw new Error('A chat photo must be 5 MB or smaller.');
  return { kind: 'photo', uri };
}

export function removeLocalChatFile(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Local cleanup does not affect a server-confirmed message.
  }
}

export function persistChatAttachment(attachment: LocalChatAttachment, id: string): LocalChatAttachment {
  const source = new File(attachment.uri);
  if (!source.exists) throw new Error('The selected file is unavailable. Choose or record it again.');
  if (source.size < 1 || source.size > maxPhotoBytes) throw new Error('Attachments must be 5 MB or smaller.');
  const destination = new File(Paths.document, `fieldtrack-chat-${id}.${attachment.kind === 'voice' ? 'm4a' : 'img'}`);
  source.copy(destination);
  return { ...attachment, uri: destination.uri };
}

export async function encodeChatAttachment(attachment: LocalChatAttachment) {
  if (attachment.kind === 'photo') return visitPhotoData(attachment.uri);
  const file = new File(attachment.uri);
  if (!file.exists || file.size < 1 || file.size > maxPhotoBytes) {
    throw new Error('The recording is unavailable or exceeds 5 MB.');
  }
  return file.base64();
}

export function cacheChatMedia(id: string, data: string, contentType: string) {
  const extension = contentType === 'audio/mp4' ? 'm4a' : contentType === 'image/png' ? 'png' : 'jpg';
  const file = new File(Paths.cache, `fieldtrack-chat-${id}-${Date.now()}.${extension}`);
  file.create({ overwrite: true });
  try {
    file.write(data, { encoding: 'base64' });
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
