# Tasks: Another file ends what was prepared in the file before (proxy)

Issue torrent-tv/meta#574, stage 3, AC 3.8. One commit with a proxy `patch` changeset, before the commit of `soundtrack-fact`; it builds, runs and passes `bash scripts/check.sh all`.
No test starts a torrent. "Design" is `design.md` of this change.

- [x] 1.1 `services/viewer/Viewers.js`: `selectsFile` clears `warmingAudioId`, `warmingVariantId` and `warmingSince` on another file. AC 3.8.
- [x] 1.2 `services/server/ViewerRequests.js`: `adoptSeek` in another file cancels the viewer's move before `selectsFile`. `Renditions.js`: `cancelSameHeightSwitch` drops the marks of the lines said also when the output is gone. AC 3.8.
- [x] 1.3 `services/viewer/choices.js`: whether the viewer is in another file than an output's, in `viewerRelationsFor`. `Renditions.js`: `prepareAudioTrack`, `prepareVariant` and `#beginMove` ask it after their wait; `QualityController.js` ends the judgement on `isInAnotherFile`, and asks the same relation after it has read the stream (`wire-outputs.js`; Design, "A judgement of the file before"). Design, "A preparation still being opened". AC 3.8.
- [x] 1.4 `docs/logs.md`: the lines of Design, "Log lines". This change is archived in the same commit.

## Acceptance

| AC 3.8 | Check, in `test/no-torrent/` |
|---|---|
| A soundtrack prepared in the file before decides nothing in the next | "A soundtrack prepared in the file before" |
| A step prepared in the file before holds no place | "A step prepared in the file before" |
| A move begun in the file before is ended whole | "A move to another bitrate limit begun in the file before", also with its output already gone |
| What was still being opened is not recorded | "The output was still being opened when the file changed": three runs, and a fourth in which the viewer is back in the first file |
