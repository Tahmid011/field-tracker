import type { Timestamp } from 'firebase/firestore';

export type ZoneCenter = { latitude: number; longitude: number };
// Phase 2A circles have no type field, including when edited.
export type ZoneCircle = ZoneCenter & { type?: never; radiusMeters: number };
export type PolygonZone = { type: 'polygon'; points: ZoneCenter[] };
export type ZoneShape = ZoneCircle | PolygonZone;
export type ZoneFields = ZoneShape & { name: string; active: boolean };
export type Zone = ZoneFields & { id: string; companyId: string; updatedAt: Timestamp };
