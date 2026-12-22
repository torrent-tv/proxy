# Proposal: decoded WMA Pro sound is labelled by its sample count after the decoder's start delay

Issue: torrent-tv/meta#239, field check of 2026-12-22 (AC-9, round 3). Diagnosis: meta
`research/diagnosis-ttv239-ac9-round3-2026-12-22.md` (revised A1 and its "P1 fix"; facts F1, measurements M1, M2, M3).
Code anchors are proxy `origin/main` 080e1e5c. No paired server change.

## Why

Field check of 2026-12-22 (proxy 2.108.54, film `c0930.com_chijyo0073.wmv`, WMA Pro sound): the last audio piece of run
#783..#783 was refused (`segment-end-outside-interval-soun`, 3 040 samples short of its interval, PL 11:44:40.018), the run
failed (`publication-failed #783..#783`, 11:44:40.021), and the page got HTTP 500 for `segment-00783.mp4` (11:44:44.233).

Measured on the Home Assistant host (no torrent; the film's bytes were in the add-on's piece store), with the proxy's own
input and command (M2.3, M2.4: the same piece file as the field's to the tick):

1. At the start of every run's input the WMA Pro decoder outputs nothing for its first two frames and gives the frames it
   then outputs no timestamp; ffmpeg numbers them on from the input's first packet time. Every sample up to the first frame
   that carries a packet's time (the "step", 3552 to 4608 samples after frame 4 to 17, M2.10) is labelled 4072-4120
   samples (85 ms) earlier than its place in the film (M3.6, 9 of 9 starts dumped). The decoded sound is continuous and
   bit-identical to a decode of the whole film (M3.4, M3.6).
2. The run's filter takes its window by these labels (`atrim=start=S:end=E`, `services/encode/admitted-command.js:48`).
   A window that starts before the step holds the film's sound from 85 ms after the window's start: a piece closed by the
   filter end (no interior cut, `-segment_time`) gets 4 s less 85 ms of samples and is refused (#783: the filter kept 187936
   of 192000, M2.9); a piece closed by a muxer cut is filled to its 4 s from the input past the window and passes with
   its sound placed 85 ms early (the 88 published pieces of the window, lag 4072-4128 samples, M3.8 "today").
3. Labelling each sample by its count removes both effects: with `asetpts` in front of `atrim` the filter-closed window
   holds 192000 of 192000 samples in 11 of 11 starts, with lag -24 to +32 samples for starts 0 to 2 packets before the
   proxy's start (M3.8 "fix"; the proxy's WMA inputs start at the packet that holds the window start,
   `PacketIndex.js:27`, so the measured 0-packet case is the proxy's).

The viewer's gain: no HTTP 500 and no stopped film on a piece closed by a run's end, and the sound of every WMA Pro piece
placed within one millisecond of the film's own audio times instead of 85 ms early.

## What changes

- New `services/encode/decoder-start-delay.js` with `decoderStartDelaySamples(track)`: the samples the track's decoder
  drops at the start of an input, 0 unless the track is WMA Pro.
- `services/encode/admitted-command.js` `buildAdmittedCommand`: when audio is transcoded and the delay is above 0, the audio
  filter starts with `asetpts=<first audio packet pts - origin>/TB+(N+<delay>)/SR/TB,` before `atrim`.
- Documentation of the run's audio filter, and a changeset (`fix`).

## Recorded limits (out of scope; each with the measurement that settles it)

1. The picture's placement. Assumption: the picture is placed by its own packet times, so it is not shifted. Settles it:
   `ffprobe -show_frames -select_streams v:0` of a fresh start against the video packet times (about 1 min on the host,
   bytes present).
2. Piece #791 (3 072 samples short, F1.3) was not reproduced: its input needs piece 792, absent from the host (M2.1). That
   the same cause and fix apply is an assumption. Settles it: the same M2/M3 procedure with those bytes (host).
3. The second dropped frame is measured (M3.6, 9 of 9 starts) and not traced in the source; one dropped frame is `skip_frame`
   (`wmaprodec.c:427`, `:1518-1521`, FFmpeg release/8.1). Settles it: the ffmpeg source trace, or the same measurement on
   an ffmpeg of another version (the delay is a measured constant of ffmpeg 8.1.3).
4. Other WMA decoders (`wmav1`, `wmav2`, `wmalossless`): no such film on the host; their delay is taken as 0 (today's
   command). Settles it: the M3 procedure on a film of each.
5. A start near 1725 s (about piece 440): no bytes on the host (M2 analysis 5). The delay is a property of the decoder's
   start on each input (11 of 11 starts, at 80-280 s and 3104-3160 s), so no dependence on position is expected; an
   assumption until a mid-film start is measured on the host.
6. A start 10 packets before the window: lag 960 samples (M3.8); the proxy's inputs do not start there.
