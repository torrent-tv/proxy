# Design: decoder-start-delay (torrent-tv/meta#239, field check of 2026-12-22, round 3)

Code anchors are proxy `origin/main` 080e1e5c; re-locate by name. M2 and M3 are sections of the diagnosis
`research/diagnosis-ttv239-ac9-round3-2026-12-22.md`; their raw procedure is there (host, no torrent).

## 1. Facts

1. `services/encode/admitted-command.js:44-48`: `audioTrack`, `audioSampleRate`, and for transcoded audio
   `-af atrim=start=<relativeStart>:end=<relativeEnd>,aresample=async=1:first_pts=<round(relativeStart * sampleRate)>`;
   `:52` `-to relativeEnd`; `:53-54` `-segment_times` of the interior cuts, else `-segment_time endSeconds - cutOrigin`.
2. `origin = admittedInput.originSeconds` (the least packet `pts` of all tracks, `AdmittedInput.js:52`); the first audio
   packet is `admittedInput.tracks.find(input => input.track.type === "audio").packets[0]`, with `pts` in seconds on the same
   clock.
3. The audio track is an `AsfContainer` `AudioTrack`: `codecId` `"wmapro"` (`AsfContainer.js:19-20`, tag 0x162) and
   `codecPrivateB64` the WAVEFORMATEX extra bytes (`:125-127`), 18 bytes for this film: `1800 0300 0000 0000 0000 0000 0000
   e000 0000`, `decode_flags` (bytes 14-15, UInt16LE) 0x00e0 (M3.5). `samplingFrequency` 48000.
4. FFmpeg release/8.1 `libavcodec/wmaprodec.c:434-439`: samples per frame `1 << ff_wma_get_frame_len_bits(sample_rate, 3,
   decode_flags)`; `wma_common.c`: for version 3, sample rate up to 16000 gives 9, up to 22050 gives 10, up to 48000 gives
   11, up to 96000 gives 12, else 13; then `decode_flags & 6`: 2 adds 1, 4 subtracts 1, 6 subtracts 2. For this film
   2048 samples per frame.
5. Measured (M2.10, M3.6, M3.8): two frames of 2048 samples are missing before the first timed frame; the labels before it
   are 4072-4120 samples early; with `asetpts=N+4096` in front of the run's filter, 192000 of 192000 samples in 11 of 11 starts.
6. Today's output times are already a sample count from `first_pts` inside the run (the step is 85 ms, below
   `aresample`'s default `min_hard_comp` of 0.1 s, so the count runs straight across it, M3.8 "today"), so the pieces of
   one run keep their timing between each other.

## 2. Decisions

### 2.1 `decoderStartDelaySamples(track)`

New file `services/encode/decoder-start-delay.js`:

```js
// Frames the WMA Pro decoder drops at the start of each input before it outputs sound. Measured on the Home Assistant
// host, ffmpeg 8.1.3, torrent-tv/meta#239 diagnosis M2.10 and M3.6: the labels of the frames before the first timed frame
// are 4072-4120 samples early, 2 x 2048, in 11 of 11 starts (a constant chosen from that measurement, not derived: one
// of the two is `skip_frame` in wmaprodec.c, the other is not traced in the source).
const WMA_PRO_FRAMES_WITHOUT_OUTPUT = 2;
export function decoderStartDelaySamples(track) { ... }
```

Rules, in this order:
1. `track?.codecId !== "wmapro"` returns 0.
2. `Buffer.from(track.codecPrivateB64 ?? "", "base64")` shorter than 18 bytes returns 0.
3. `sampleRate = track.samplingFrequency`; not a positive finite number returns 0.
4. `decodeFlags = bytes.readUInt16LE(14)`; `bits = sampleRate <= 16000 ? 9 : sampleRate <= 22050 ? 10 : sampleRate <= 48000 ? 11 :
   sampleRate <= 96000 ? 12 : 13`; then `switch (decodeFlags & 6)`: 2 adds 1, 4 subtracts 1, 6 subtracts 2.
5. Returns `WMA_PRO_FRAMES_WITHOUT_OUTPUT * 2 ** bits`.

The module is the one owner of the delay: no other code names the number or the codec.

### 2.2 The audio filter in `buildAdmittedCommand`

After `audioSampleRate` is known (`:47`), compute
`const startDelay = transcodeAudio ? decoderStartDelaySamples(audioTrack) : 0;` and
`const firstAudioPts = admittedInput.tracks?.find(input => input.track.type === "audio")?.packets?.[0]?.pts;`.
When `startDelay > 0` and `firstAudioPts` is finite, the filter string is

```
asetpts='max(PTS,<ffmpegSeconds(firstAudioPts - origin)>/TB+(N+<startDelay>)/SR/TB)',atrim=start=...:end=...,aresample=async=1:first_pts=...
```

The expression is quoted (`'...'`) because the comma inside `max(...)` would otherwise end the filter in ffmpeg's
filtergraph syntax.

When `startDelay` is 0, or no first audio packet is known, the filter is today's, byte for byte. `N` and `SR` are
`asetpts`'s own variables (consumed samples; sample rate), `TB` the filter's time base. `atrim`, `aresample`, `-to`,
`-segment_time(s)`, `cutTimes`, the picture's arguments and `-output_ts_offset` stay as they are. The term applies to
audio-only runs and to muxed runs alike (the filter is the same string).

Why `max` with the decoder's own time `PTS` (review round 1 of proxy PR 143): the frames before the input's first timed
frame carry ffmpeg's extrapolation from the first packet, `first + N/SR`, which the count term exceeds by the delay, so
they take the count term; from the first timed frame on, the decoder's time is the sound's place within -24..+32 samples
(M3.6), and the two terms differ by the measured drop minus `<startDelay>` (4072-4120 against 4096 in M3, 3552-4608 in
M2.10), so `max` keeps the later of two labels at most 512 samples apart there. A source timestamp gap after the first
timed frame raises `PTS` above the count term, so the gap keeps its length and `aresample=async=1` fills it as today
(`admitted-command-local.test.js:143`). A count term alone would close such a gap up and place the sound after it early by
the gap's length.

Why the packet's time and not the window start: each sample's label is the time of the input's first audio packet plus
its count (`N + delay`) over the rate; the decoded sound is continuous (M3.6), so the count is its place, and the packet
time is the film's own clock for the input's start (`PacketIndex.js:27` starts a WMA input at the packet that holds the
window start).

### 2.3 What is not needed

The cut at the run's end (the first version of this fix) and the handling of the file the muxer closes after the last cut:
with labels by count the filter end and the muxer's cuts count the same samples (M3.8 "fix"; with a PCM input today's
command already closes the piece whole, M1). `EncodeRuns` and `EncodeRun` do not change.

## 3. Order and pairing

Fourth proxy commit, after `identity-cut-removed`. Independent of the other changes of this branch and of the server.

## 4. Docs and log

1. `docs/playback-start-forecast.md`, "A piece is finished when its frames reach its cut": a paragraph that the audio filter
   of a WMA Pro run labels each decoded sample by its count after the decoder's start delay, and why (the decoder drops two
   frames at each input start and gives the next ones no time).
2. `docs/encode-architecture.md`: if it states the run's audio filter, the same sentence there (the implementer searches
   `git grep -n "atrim" docs`).
3. Log: the run line already prints the arguments, so `asetpts=` is visible; the field reading of AC-35 (6) is 0
   `segment-end-outside-interval` and 0 `publication-failed` lines for the WMA Pro runs, 0 `not publishing piece`.
4. Host confirmation (minutes, no torrent, while the field check's pieces are in the add-on's piece store): the M3
   procedure with the run's own `-af`: every filter-closed 4 s window has 192000 samples, lag within 48 samples (one
   millisecond of the packets' times).
