import { useEffect, useState } from 'react';
import { Keyboard, type KeyboardMetrics, type LayoutChangeEvent } from 'react-native';

function keyboardTop(frame?: KeyboardMetrics | null) {
  return frame && frame.height > 0 && frame.screenY > 0 ? frame.screenY : null;
}

export function useChatKeyboard(active: boolean) {
  const [top, setTop] = useState<number | null>(null);
  const [bottom, setBottom] = useState(0);
  useEffect(() => {
    if (!active) {
      setTop(null);
      return;
    }
    const show = Keyboard.addListener('keyboardDidShow', event => setTop(keyboardTop(event.endCoordinates)));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTop(null));
    setTop(keyboardTop(Keyboard.metrics()));
    return () => { show.remove(); hide.remove(); };
  }, [active]);

  // Measure the full app surface before its internal padding. adjustResize may
  // already end it at the IME. screenY includes the system navigation inset.
  function onLayout({ nativeEvent: { layout } }: LayoutChangeEvent) {
    setBottom(layout.y + layout.height);
  }
  const open = active && top !== null;
  return { open, onLayout, overlap: open ? Math.max(0, bottom - top) : 0 };
}
