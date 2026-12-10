import type AsyncStorage from '@react-native-async-storage/async-storage';
import type { Persistence } from 'firebase/auth';

// Firebase exports this at runtime from its React Native entry point, but its
// top-level `types` condition selects the web declarations before react-native.
// Keep this narrow augmentation until the SDK includes the native export there.
declare module 'firebase/auth' {
  export function getReactNativePersistence(storage: typeof AsyncStorage): Persistence;
}
