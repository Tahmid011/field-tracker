import { useEffect, useMemo, useState } from 'react';
import { watchAssignments } from './zoneAssignments';
import { watchAssignedDetails, watchZones, type ZoneFeed } from './zones';

const loading: ZoneFeed = { state: 'loading', records: [] };
const error: ZoneFeed = { state: 'error', records: [] };

// The map already needs the entire catalog. Reuse it for the selected employee.
// List details need only the linked IDs, in batches.
export function useTrackingZones(companyId: string, map: boolean, uid?: string) {
  const [attempt, retry] = useState(0);
  const [catalog, setCatalog] = useState<ZoneFeed>(loading);
  const [links, setLinks] = useState<{ uid: string; ids?: Set<string> }>();
  const [subset, setSubset] = useState<{ ids: Set<string>; feed: ZoneFeed }>();
  useEffect(() => {
    setCatalog(loading);
    if (map) return watchZones(companyId, setCatalog);
  }, [map, companyId, attempt]);
  useEffect(() => {
    setLinks(undefined);
    if (uid) return watchAssignments({ companyId, side: 'employee', id: uid },
      list => setLinks(list ? { uid, ids: new Set(list.map(item => item.zoneId)) } : undefined),
      () => setLinks({ uid }));
  }, [uid, companyId, attempt]);
  const ids = links?.uid === uid ? links?.ids : undefined;
  useEffect(() => {
    setSubset(undefined);
    if (!map && ids?.size) return watchAssignedDetails(companyId, [...ids], feed => setSubset({ ids, feed }));
  }, [ids, map, companyId]);
  const assigned = useMemo<ZoneFeed>(() => {
    if (!uid || links?.uid !== uid) return loading;
    if (!ids) return error;
    if (!ids.size) return { state: 'ready', records: [] };
    const feed = map ? catalog : subset?.ids === ids ? subset.feed : loading;
    if (feed.state !== 'ready') return feed;
    const linked = feed.records.filter(zone => ids.has(zone.id));
    return { state: 'ready', records: linked.filter(z => z.active), invalid: ids.size - linked.length };
  }, [uid, links, ids, map, catalog, subset]);
  return { catalog, assigned, retry: () => retry(n => n + 1) };
}
