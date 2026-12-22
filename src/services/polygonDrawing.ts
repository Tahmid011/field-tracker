import type { ZoneCenter } from '../types/zone';
import { maxPoints, polygonError, validCoordinate } from './zoneGeometry';

export type Drawing = {
  points: ZoneCenter[];
  mode: 'draw' | 'pan' | 'finished';
  moving?: number;
  error?: string;
};
export type DrawingAction =
  | { kind: 'draw' | 'pan' | 'finish' | 'undo' | 'clear' }
  | { kind: 'move'; index: number }
  | { kind: 'tap'; point: ZoneCenter };

export function changeDrawing(state: Drawing, action: DrawingAction): Drawing {
  const { points, moving, mode } = state;
  if (action.kind === 'draw' || action.kind === 'pan') return { points, mode: action.kind };
  if (mode === 'finished') return state;
  switch (action.kind) {
    case 'move':
      return points[action.index] ? { points, mode: 'draw', moving: action.index } : state;
    case 'clear':
      return { points: [], mode: 'draw' };
    case 'undo':
      return { points: points.slice(0, -1), mode };
    case 'finish': {
      const error = polygonError(points);
      return error ? { points, mode, error } : { points, mode: 'finished' };
    }
    case 'tap': {
      if (mode === 'pan') return state;
      const { point } = action;
      if (!validCoordinate(point)) return { ...state, error: 'Choose a valid map position within ±85° latitude.' };
      if (moving === undefined && points.length >= maxPoints) return { ...state, error: 'Limit reached. Move a point or finish drawing.' };
      if (points.some((p, i) => i !== moving && p.latitude === point.latitude &&
          (p.longitude === point.longitude || Math.abs(p.longitude - point.longitude) === 360))) {
        return { ...state, error: 'This point already exists. Choose a different position.' };
      }
      const next = points.slice();
      next[moving ?? points.length] = point;
      return { points: next, mode };
    }
  }
}
