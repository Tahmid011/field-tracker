import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Modal, Pressable, StyleSheet, Text, View, type FlatListProps } from 'react-native';
import type { StoreVisit } from '../types/visit';
import type { VisitMedia } from '../services/visitMedia';
import { Icon } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';
import VisitPhotoViewer from './VisitPhotoViewer';

type Props = { visit: StoreVisit; media: VisitMedia };
type Item = Props & { index: number };

function usePhoto({ media, visit, index }: Item, kind: 'thumbnail' | 'photo' | null) {
  const [uri, setUri] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!kind) return;
    let active = true;
    setFailed(false);
    media.get(visit, index, kind).then(value => {
      if (active) setUri(value);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [media, visit.id, index, kind, attempt]);
  function onError() {
    if (kind) media.invalidate(visit, index, kind);
    setUri('');
    setFailed(true);
  }
  return { uri, failed, onError, retry: () => setAttempt(value => value + 1) };
}

function Tile(props: Item & { width: number; visible: boolean; open: () => void }) {
  const { visit, index, width, visible, open } = props;
  const legacy = visit.photoThumbnails?.[index] !== true;
  const image = usePhoto(props, visible && !legacy ? 'thumbnail' : null);
  const label = 'Visit photo ' + (index + 1);
  return <View style={{ width }}>
    <Pressable accessibilityRole="button" accessibilityLabel={'Open ' + label} onPress={open}
      style={({ pressed }) => [styles.tile, pressed && { opacity: 0.75 }]}>
      {image.uri ? <Image style={StyleSheet.absoluteFill} source={{ uri: image.uri }} onError={image.onError} />
        : legacy || image.failed ? <>
          <Icon name="photo" size={22} />
          <Text style={styles.link}>{legacy ? 'View original' : 'Open photo'}</Text>
        </> : <ActivityIndicator color={colors.primary} accessibilityLabel="Loading preview" />}
      <Text style={styles.number}>{index + 1}</Text>
    </Pressable>
    {image.failed && <Pressable accessibilityRole="button" accessibilityLabel={'Retry preview for ' + label}
      style={styles.retry} onPress={image.retry}><Text style={styles.link}>Retry preview</Text></Pressable>}
  </View>;
}

function Viewer(props: Item & { close: () => void; select: (index: number) => void }) {
  const image = usePhoto(props, 'photo');
  return <VisitPhotoViewer {...image} index={props.index} count={props.visit.photoTypes.length}
    close={props.close} select={props.select} />;
}

const viewabilityConfig = { itemVisiblePercentThreshold: 1 };

export default function VisitGallery({ visit, media }: Props) {
  const [width, setWidth] = useState(0);
  const [visible, setVisible] = useState<number[]>([]);
  const onVisible = useCallback<NonNullable<FlatListProps<string>['onViewableItemsChanged']>>(({ viewableItems }) => {
    setVisible(viewableItems.flatMap(item => item.index == null ? [] : [item.index]));
  }, []);
  const [index, select] = useState<number | null>(null);
  const count = visit.photoTypes.length;
  const tileWidth = Math.min(158, Math.max(106, (width - space.sm * (count - 1)) / count));
  const close = () => select(null);
  return <View style={styles.gallery} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    <Text style={type.label}>Store photos · {count}</Text>
    {width > 0 && <FlatList horizontal data={visit.photoTypes} keyExtractor={(_, i) => String(i)}
      contentContainerStyle={styles.strip} showsHorizontalScrollIndicator={false}
      viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onVisible}
      renderItem={({ index: i }) => <Tile visit={visit} media={media} index={i} width={tileWidth}
        visible={visible.includes(i)} open={() => select(i)} />} />}
    {index !== null && <Modal visible animationType="fade" onRequestClose={close}>
      <Viewer key={index} visit={visit} media={media} index={index} select={select} close={close} />
    </Modal>}
  </View>;
}

const styles = StyleSheet.create({
  gallery: { gap: space.sm },
  strip: { gap: space.sm },
  tile: { width: '100%', aspectRatio: 1.12, alignItems: 'center', justifyContent: 'center', gap: space.xs,
    borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.canvas, borderColor: colors.border, borderWidth: 1 },
  number: { position: 'absolute', bottom: 6, left: 6, borderRadius: radius.sm, backgroundColor: '#111827BB',
    color: colors.card, fontSize: 12, fontWeight: '700', paddingHorizontal: space.sm, paddingVertical: 2 },
  link: { ...type.link, fontSize: 12, textAlign: 'center' },
  retry: { minHeight: 44, justifyContent: 'center' },
});
