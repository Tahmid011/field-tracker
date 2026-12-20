import React, { useEffect, useState } from 'react';
import { Image, Modal, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { fetchChatAttachment } from '../services/chat';
import { cacheChatMedia, removeLocalChatFile } from '../services/chatMedia';
import type { Profile } from '../types/account';
import type { ChatMessage, ChatRoom, LocalChatAttachment } from '../types/chat';
import { chatStyles as styles } from './chatStyles';
import { VoicePlayback, voiceAvailable, voiceTime } from './ChatVoice';

import { colors, radius } from '../ui/theme';
import { Tool } from './ChatControls';

function Photo({ uri, compact }: { uri: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  return <>
    {error ? <Text accessibilityRole="alert" style={styles.error}>The photo could not be displayed.</Text>
      : <Pressable accessibilityRole="button" accessibilityLabel="View full-screen photo" onPress={() => setOpen(true)}>
        <Image source={{ uri }} style={[media.thumbnail, compact && media.draft]} resizeMode="cover" onError={() => setError(true)} />
      </Pressable>}
    <Modal visible={open} onRequestClose={() => setOpen(false)} animationType="fade">
      <SafeAreaView style={media.fullscreen}>
        <View style={media.close}><Tool title="Close photo" onPress={() => setOpen(false)} /></View>
        <Image source={{ uri }} style={media.fullImage} resizeMode="contain" accessibilityLabel="Chat photo" />
      </SafeAreaView>
    </Modal>
  </>;
}

export function AttachmentPreview({ attachment, compact = true }: { attachment: LocalChatAttachment; compact?: boolean }) {
  if (attachment.kind === 'photo') return <Photo compact={compact} uri={attachment.uri} />;
  return voiceAvailable ? <VoicePlayback uri={attachment.uri} durationMs={attachment.durationMs} /> : <Text style={styles.muted}>Voice message</Text>;
}

export default function ChatAttachment({ profile, room, message }: {
  profile: Profile;
  room: ChatRoom;
  message: ChatMessage;
}) {
  const attachment = message.attachment!;
  const [requested, setRequested] = useState(attachment.kind === 'photo');
  const [uri, setUri] = useState('');
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const roomId = room.id;
  const { id, removedAt } = message;
  useEffect(() => {
    if (!requested || removedAt) return;
    let active = true;
    let file = '';
    setError(false);
    setUri('');
    fetchChatAttachment(profile, room, id).then(async result => {
      if (!active) return;
      file = await cacheChatMedia(id, result.data, result.contentType);
      if (!active) return removeLocalChatFile(file);
      setUri(file);
    }).catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      if (file) removeLocalChatFile(file);
    };
  }, [profile, roomId, id, removedAt, requested, retry]);

  if (attachment.kind === 'voice' && !voiceAvailable) {
    return <Text style={styles.muted}>Voice message · {voiceTime(attachment.durationMs ?? 0)} · Requires the updated app build</Text>;
  }
  if (!requested) return <Tool title={`Load voice message · ${voiceTime(attachment.durationMs ?? 0)}`} onPress={() => setRequested(true)} />;
  if (error) return <Tool title="Retry loading attachment" onPress={() => setRetry(value => value + 1)} />;
  if (!uri) return <Text style={styles.muted}>Loading {attachment.kind === 'photo' ? 'photo' : 'voice message'}…</Text>;
  return <AttachmentPreview compact={false} attachment={{ kind: attachment.kind, uri, durationMs: attachment.durationMs }} />;
}

const media = StyleSheet.create({
  thumbnail: { width: 224, maxWidth: '100%', aspectRatio: 1.4, borderRadius: radius.md, backgroundColor: colors.border },
  draft: { width: 72, aspectRatio: 1 },
  fullscreen: { flex: 1, backgroundColor: colors.text },
  close: { alignSelf: 'flex-end', margin: 24 },
  fullImage: { flex: 1, width: '100%' },
});
