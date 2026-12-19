# Phase 8G | Photos and five-minute sharing

## Upload behavior

One authorized Android rebuild is needed to include [expo-image-manipulator for SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/imagemanipulator/). No signing, build or cloud deployment is part of this change. The stricter server checks require a future rollout of `storeVisit` and `chat`. Coordinate client adoption before enforcing them on old clients.

[Photo preparation](src/services/photos.ts) decodes the selected file with bounded dimensions. The Android loader uses Glide to orient the bitmap. Saving a new JPEG avoids copying EXIF, including GPS. The original gallery file stays untouched. The normal flow preserves aspect ratio. Only **Crop from gallery** requests an edit.

The first passing result wins. Long-edge caps are 1920, 1664, 1440 and 1280 pixels with JPEG quality 93, 88, 83, 78 and 73 at each size. Large misses can skip the lowest settings. Both upload handlers cap decoded images at **499,999 bytes**. Existing media and the 5 MiB voice limit are unchanged. A file that cannot fit at the quality floor requires cropping or a closer photo. Readability needs human review. Tap the optimized preview before sending, especially for fine print.

On submission the app copies the optimized file into its private documents directory for the existing account-scoped draft or outbox. Retry reuses the visit ID, photo index and receipts or the chat message ID. Confirmed or discarded copies are cleaned up. Before submission previews remain temporary. Existing uploaded photos are never recompressed. A legacy visit checks receipts before converting a missing upload and pauses for preview. A legacy chat photo is converted locally when the outbox opens. Check device storage, backup exclusions and shared-device controls before release. App-private persistence adds no new encryption.

### Desktop measurements

Local Java ImageIO proxy using the same dimension/quality ladder and real JPEG/PNG inputs. This measures file bytes, excluding base64 and request overhead. Android's codec, picker and resizing can produce different sizes. The first two samples are re-encoded variants of the cereal photograph. The PNG shelf sample is derived from the same source. The portrait was rotated upright before the desktop comparison.

| Input | Original bytes | JPEG bytes | Dimensions / quality | Saved |
| --- | ---: | ---: | --- | ---: |
| Approx. 2 MB JPEG | 2,026,467 | 451,347 | 1664 × 1248 / 73 | 77.73% |
| Approx. 5 MB JPEG | 5,151,681 | 453,744 | 1664 × 1248 / 73 | 91.19% |
| Cereal shelf JPEG | 9,357,032 | 454,737 | 1664 × 1248 / 73 | 95.14% |
| Portrait aisle JPEG | 4,071,733 | 444,949 | 1248 × 1664 / 73 | 89.07% |
| Shelf PNG | 7,933,248 | 491,320 | 1664 × 1248 / 78 | 93.81% |

A separate synthetic portrait invoice PNG kept its heading, product rows and invoice number readable at 1080 by 1920. Its 25,803 bytes became 56,709 bytes at quality 93. Small flat-color PNG screenshots can grow when converted to JPEG.

Visual comparison of [Vauxford's cereal shelf](https://commons.wikimedia.org/wiki/File:Tesco_Supermarket_(Cereal).jpg) retained the £1 and £3 price signs and main cereal names. Small shelf copy softened. In [MildredStore's grocery aisle](https://commons.wikimedia.org/wiki/File:Groceries_line_the_aisle.jpg) distant labels were too small to rely on. Use a close-up for small text. No sample images are committed.

## GPS behavior and simulated savings

One hour from time zero, one fresh authorized callback per requested interval, no retries or OS delays. Counts are writes to the same `liveLocations/{uid}` document. Phase 8B is the earlier simulated baseline.

| Mode | 8B writes/hour | 8G writes/hour | Reduction |
| --- | ---: | ---: | ---: |
| Foreground moving | 90 | 12 | 86.7% |
| Foreground stationary | 45 | 12 | 73.3% |
| Background moving or stationary | 60 | 12 | 80% |

[Timing configuration](src/services/liveTracking.ts) holds both 300,000 ms targets and the 480,000 ms stale threshold. Balanced live fixes retain three decimal places and at least 80 m reported uncertainty. Distance filtering stays off, so a fresh stationary heartbeat is due each interval. Deduplication tolerates five seconds of jitter. If shortening intervals, respect the Firestore 30-second floor and leave stale-time headroom. Old native registrations with a different interval are invalidated. Re-enable background sharing after upgrade.

Check-in, checkout and visit capture use a separate high-accuracy foreground request. Live fixes older than 40 seconds are dropped even if the reporting interval is longer. No offline coordinate queue is used. Admin status uses the server update time, refreshes about every five seconds and treats a lost connection as stale. A last known point can remain visible until checkout or expiry. Live status indicates recency, not proof that sharing is still enabled.

Stop, confirmed checkout and logout invalidate local sharing. Foreground permission checks run about every ten seconds and on resume. The app also observes profile and shift changes independently of GPS. Android can suspend JS or stop delivering callbacks after revocation. The background task checks permissions and remote shift authorization on callbacks even without a usable point. Detection in a sleeping app can take the next callback (nominally five minutes), longer if offline or OS-delayed. There is no guaranteed immediate remote stop. Server rules still reject unauthorized writes.

## Pixel 7 acceptance after authorized rebuild

1. Use isolated test accounts and approved non-sensitive photos. Try camera and gallery, portrait with rotation/GPS tags, landscape, PNG screenshot and 2 MB, 5 MB and larger files. Tap previews, inspect text and orientation, test crop or retake, and compare gallery originals. Verify stored objects have no GPS EXIF, match the preview and are each below 500,000 bytes. Verify older media and voice playback.
2. Submit four visit photos, then private and group photos. Toggle airplane mode during transfer, reopen, switch accounts, return to the owner and retry. Verify stable IDs, one record and one unread increment per eligible recipient. Compare object counts, receipts and bytes.
3. With an admin observer run 20 minutes each stationary and moving, first foreground then locked with explicit background consent. Verify the persistent notification and single document. Check exact timestamps, weak signal, Battery Saver, disconnection beyond eight minutes and fresh recovery without backfill.
4. In separate runs check denial, stop, checkout, logout, permission withdrawal and remote suspension. Record service stop and last accepted write times. Confirm one-shot GPS still works with sharing disabled.
5. Compare matched full shifts on both builds with similar brightness, signal and travel. Record battery percentage per hour, callbacks, radio traffic, accepted writes, maximum gaps and accuracy. Simulated write savings do not measure battery savings.
