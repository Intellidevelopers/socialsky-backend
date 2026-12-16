# P2.2 Mobile sound details

Before this change, the Home reel exposed a disc that toggled mute. Code inspection found no track detail route from that surface, no clip list for a sound and no direct way to reuse the track there. The disc still toggles mute. A separate title and artist control opens the new detail screen.

| Acceptance criterion | Observed with local test adapters |
| --- | --- |
| Route by ID and authorize the track before listing clips | 1 attribution action passed the track ID, 1 clip opened PostView and 1 Use sound action passed the ID into the Post tab. No audio URLs were passed through navigation. |
| Bound reads on mobile | 12 clips requested per page. A simulated failed next page preserved the initial clip. A retry returned 2 distinct eligible videos after excluding duplicates, a non-video item and a blocked account. |
| Keep playback opt-in | 0 players created on initial load. An unavailable track resulted in 0 clip calls. Disallowed asset URLs resulted in 0 players. |
| Stop a preview on exit, background, account change, completion or the 30-second playback status threshold | 5 of 5 scenarios unloaded exactly once. |
| Do not play a late native result after cancellation | 0 plays and 1 unload each for a second tap and for leaving while loading. |

Run `node --test scripts/tests/sound-details.test.cjs scripts/tests/playback-focus.test.cjs` in the mobile project. The focused run passed 9 of 9, including 6 new sound checks. Tests exercise the actual screen callbacks, session handling, API methods and playback controller using local adapters. The list renders thumbnails only. Pagination and previews require explicit user action.

The authenticated server controls eligibility. A denied request leaves the detail unavailable. The composer retrieves the sound again before use. Physical Android playback, network transfer, audio focus and screen reader checks remain unverified. The preview threshold bounds playback time, with native status callback granularity. It does not guarantee a byte limit for audio buffering.
