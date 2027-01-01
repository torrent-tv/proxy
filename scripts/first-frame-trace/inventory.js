/** Independent requirement census, not an inventory derived from observed trace rows.
 * Audit: torrent-tv/meta 9493eed0d030900394ea1dd2e7bab8d05e138dde,
 * research/first-frame-forecast-audit-2026-12-28.md, operation inventory.
 * Producer assignments: the Assigned inventory tables of #596, #597, #598, #600, #601.
 * The two B4 entries have different contextual keys; original audit labels and
 * baseline coverage (L, M, N, I) remain historical, not verdicts on this capture.
 */
import { FORECAST_PREDICTION_EVENTS, OPENING_ROW_IDS, ownsOpeningRow } from "../../contract/actual-trace.js";
import { DELIVERY_ROW_IDS } from "../../contract/delivery-trace.js";
import { contractAdapter, clockWitnessesForContract, readinessObservationsForContract, subtitleProvenanceForContract, nativeCheckpointsForContract, forecastPredictionsForContract, playlistRetentionForContract, OBSERVATION_EVENTS } from "./intake.js";

const audit = [
  ["A0", "E", 596, 282, "Accept viewer action; set `t0`. Input or chosen file → t0 on browser clock. Single file keeps original mark, playlist choice restarts it. Seek starts at intent. Action event, no price.", "+..D"],
  ["A0.0", "W", 597, 283, "Decode torrent bytes from address. Address payload → decoded bytes before A0.1. Browser main thread, no byte decoder rate.", "+−−N"],
  ["A0.1", "W", 597, 284, "Read selected torrent file. Local or reconstructed File → arrayBuffer, before parse. Local file read can overlap early connection. No unread byte or device service sample.", "+−−N"],
  ["A0.2", "W", 597, 285, "Parse bencode and derive info hash. Bytes → parsed metadata and hash before A1. Browser CPU, no remaining parse units.", "+−−N"],
  ["A1", "W", 597, 286, "Store parsed source details. A0.2 → session details installed synchronously. Separate magnet entry. No residual state update cost.", "+−−N"],
  ["A2", "H", 597, 287, "Acquire transport, including any unfinished early connection. Demand → usable transport. Reuses live acquisition or starts attempts. Only unfinished portion after t0 matters.", "+..N"],
  ["A2.1", "W", 597, 288, "Ask server to choose a proxy. No suitable connection → choose response, signalling server and browser. May finish before A0 under standalone wait. No queue or round trip forecast.", "+−−N"],
  ["A2.2", "H", 597, 289, "Signal media connection and apply answer. Session assigned → signalling exchange ends. Contains offer and answer, overlaps channel creation and candidates.", "+..N"],
  ["A2.2.1", "W", 597, 290, "Open signalling WebSocket and receive assigned session. Chosen proxy → WebSocket session assignment. Depends on signalling path, not a transfer at measured media rate.", "+−−N"],
  ["A2.2.2", "W", 597, 291, "Create and send local SDP offer. Session → create, install and send local offer. Browser and signalling path overlap gathering.", "+−−N"],
  ["A2.2.3", "W", 597, 292, "Apply remote SDP answer. Remote answer → set remote description. Releases queued candidate handling. No measured future signalling service.", "+−−N"],
  ["A2.2.4", "W", 597, 293, "Apply remote ICE candidates, one span per candidate. Each received candidate → applied or failed after remote description. Connection and candidate context. Other candidates may race it.", "+−−N"],
  ["A2.2.5", "H", 597, 294, "Gather and send local ICE candidates. Start gathering → gathering closes. Local candidate events overlap channel negotiation. Entire list need not finish for data.", "+..N"],
  ["A2.2m", "W", 597, 295, "Open media data channel. Media transport creation → open. Browser, network and proxy peer. Overlaps signalling and control. No handshake service model.", "+−−N"],
  ["A2.2c", "W", 597, 296, "Open separate control channel. After media answer → separate control channel opens on shared path. Concurrent with unfinished media channel. No control handshake price.", "+−−N"],
  ["A2.J", "D", 597, 297, "Join media and control readiness. Both-open event at later channel opening. Common connection key. Logical maximum only, no forecast of either arrival.", "+..N"],
  ["A2.3", "W", 597, 298, "Ping control connection. Control ping → reply or failure on opened channel. Observed latency cannot identify next request.", "+−−N"],
  ["A2.4", "H", 597, 299, "Retry after public-only connection failure. Public route failure → permission sequence and local attempt. Conditional repetition of A2, no fixed retry count.", "+..N"],
  ["A2.4.1", "W", 597, 300, "Read browser local-network permission state. Retry → browser permission query settles. State recorded. Granted, denied and prompt diverge.", "+−−N"],
  ["A2.4.2", "W", 597, 301, "Show permission explainer. Explanation needed → page shows prompt. Browser event loop, no render service.", "+−−N"],
  ["A2.4.3", "X", 597, 302, "Wait for viewer to click Allow. Prompt visible → viewer chooses Allow. External decision, unbounded, independent of media.", "+−−N"],
  ["A2.4.4", "X", 597, 303, "Request local-network permission from the browser. Click → browser permission decision. May require another user gesture. Not priced.", "+−−N"],
  ["A2.4.5", "X", 597, 304, "Wait for viewer to check permission again. Denied or undecided → viewer checks again. External wait before another query.", "+−−N"],
  ["A2.5", "W", 597, 305, "Probe media-link rate. Transport acquired → asynchronous probe finishes. Bytes over elapsed time give early link sample, not probe completion. Open probe competes in Link. Can overlap A3–A12.", "+~−N"],
  ["A3", "W", 597, 306, "Choose proxy holding the source. A2 plus hash → better holder or keep current. Selection network and registry lookup, no holder decision latency.", "+−−N"],
  ["A3r", "H", 597, 307, "Close and connect to named proxy. Better holder → close and reacquire before A4. Nested A2 events only, no distinct A3r pair.", "~..N"],
  ["A4", "W", 597, 308, "Register source on proxy. Transport plus parsed source → source key. Control upload and registration. Reuse key can skip upload, worker may continue.", "+−−N"],
  ["A5", "W", 597, 309, "Request early source estimate. Stats request → source facts and age bounds. Generic stats and A11 share this path. No separate early estimate request or number.", "~−−N"],
  ["A6", "H", 597, 310, "Request file list; wait for torrent readiness if needed. A4 → validated contents, may wait for W1 and repeat pending responses. Includes transport and server wait. No aggregate price.", "+..N"],
  ["A7", "X", 597, 311, "Choose a file from multi-file playlist. Several playable files → viewer choice. Excluded before chosen-file t0. Warm-up may run while choosing.", "+..N"],
  ["A8", "W", 597, 312, "Register warm-up source request. Eligible file → transport and background registration settle. Can overlap plan. No independent fill from legacy warm route or numeric warm duration.", "+−−N"],
  ["A9", "W", 597, 313, "Ask server for filename capacity. Filename hint → capable set or skip. Browser and server registry. No future response time.", "+−−N"],
  ["A9r", "H", 597, 314, "Reconnect within restricted proxy pool. Current proxy excluded → reset, acquire via A10. No own span distinct from connection reuse or retry.", "~..N"],
  ["A10", "H", 597, 315, "Acquire transport and register source. Selected file and A9 → connection then registration, reuse permitted. Two named spans inside file attempt. Not another whole A2+A4.", "+..N"],
  ["A11", "H", 597, 316, "Poll source statistics while plan runs. Stats poll while plan pending → stop. Per-request path and bounds, not a single serial dependency. Shares transport with A12.", "+..N"],
  ["A12", "W", 597, 317, "Request playback plan. Registered file and choices → plan response. Overlaps A11. Includes P2/P3 and maybe P5 or X1. No duration from plan size.", "+−−N"],
  ["A13", "W", 597, 318, "Request fingerprint and container/track metadata. Plan → two fire-and-forget requests for fingerprint and metadata. Disk, read queue and transport contend. Neither promise awaited for playback here.", "+−−N"],
  ["A14", "W", 597, 319, "Report opening subtitle track. File choice or plan → subtitle selection reported or cancelled. Asynchronous. Only required choice enters C3. Does not price selection or its transmission.", "+−−N"],
  ["A15", "W", 597, 320, "Query codec support. Plan → browser codec verdict. Chooses copy or encode alongside track setup, no capability-query rate.", "+−−N"],
  ["A16", "H", 597, 321, "Re-run on a proxy after `cannotServe`. Cannot serve or refusal → exclude, query capacity and restart file or stall. A16 covers query, not whole retry. Prior attempts already spent.", "~..N"],
  ["A17", "W", 597, 322, "Probe direct HTTP playback. Only HTTP transport and eligible hint → direct video probe, then success, error or HLS retry. Normal adoption uses WebRTC. No occurrence assumed.", "+−−N"],
  ["B1", "W", 600, 328, "Open picture output and wait for session. Choices and transport → session allocation response. May return before physical playlist. Control path and proxy thread, no future allocation time.", "+−−N"],
  ["B2", "H", 600, 329, "Send progress report and keep-alive requests. Session → recurring progress and net reports. Parallel control load. B2 also labels C2. Open answers may consume Link, not a second B2 service.", "~..N"],
  ["B3", "H", 600, 330, "Wait for media playlist. Session → valid media playlist or master, with retries. Open playlist bytes can compete in Link. Creation, validation and retry time not forecast.", "+..N"],
  ["B4.alloc", "W", 600, 331, "Restate position changed during allocation. After allocation, changed position or generation → acknowledgement loop before playHls. Generic seek request trace, no own allocation loop pair or latency model.", "~−−D"],
  ["B5", "W", 600, 332, "Request and parse manifest, then load selected level playlist. Manifest load → parse → level request and parse. Overlaps audio selection. Link prices certain in-flight playlist bytes, no master build or parse prediction.", "+~~G"],
  ["B6.v", "W", 600, 333, "Request picture init segment (fMP4 only). Mapped video init request → body. May overlap B7.v and audio. Link subtracts received bytes if known. Unknown new init size, retained is proxy-side only.", "+~~G"],
  ["B6.a.p", "W", 600, 334, "Request soundtrack playlist. Separate audio selected → audio playlist arrives. Overlaps video level. Link handles known open dependency, not future selection or parse.", "+~~G"],
  ["B6.a.i", "W", 600, 335, "Request soundtrack init segment (fMP4 only). Mapped separate audio init → body. Own output and stream, same link as picture. Unknown new size or residual browser need.", "+~~G"],
  ["B7.v", "W", 600, 336, "Request first picture fragment. Named picture fragment request → complete body. Needs P12.v, may overlap init and audio. Link uses actual or estimated bits less received, respects releases. No separate preceding request latency.", "+~+G"],
  ["B7.a", "W", 600, 337, "Request first soundtrack fragment. Separate audio request → body, possibly awaiting picture timestamp after delivery. Link with own stream order, competes with B7.v. Received is not appended.", "+~+G"],
  ["B8.v", "W", 600, 338, "Parse/remux picture fragment. Picture loaded → parsed. Segment, level and instance. Post-load parse contributes to Page union with execution, no separate remaining parse units.", "+~~G"],
  ["B8.a", "W", 600, 339, "Parse/remux soundtrack fragment. Audio loaded → parsed, may depend on picture timing. Shared Page term, no separate service or clock-alignment wait.", "+~~G"],
  ["B9", "W", 600, 340, "Create all expected SourceBuffers. Codec announcements → expected buffers created. Browser media thread, can follow queued appends. No buffer setup cost in Page.", "+−−N"],
  ["B10.v", "W", 600, 341, "Append picture init segment. Video init append requested → acknowledged after B9. Init bytes and execution samples, no matching init price. Shared queue, excludes overlapping B12 wait.", "+~−N"],
  ["B10.a", "W", 600, 342, "Append soundtrack init segment. Separate audio init append → acknowledgement after creation. Audio buffer and browser shared work. Init samples excluded from media service.", "+~−N"],
  ["B11", "D", 600, 343, "Reach `HAVE_METADATA`. HLS setup → metadata and dimensions ready before C1. Overlaps loading and polling. Composer tests readyState, no predicted time of metadata.", "+..D"],
  ["B12.v", "W", 600, 344, "Append first picture fragment. Picture media append request → acknowledgement, behind init and buffer setup. Page union uses execution, not entire queue. Buffer later observed directly.", "+~~G"],
  ["B12.a", "W", 600, 345, "Append first soundtrack fragment. Audio media append → acknowledgement. Separate buffer, Page shared with video. Does not imply audio decoded at target.", "+~~G"],
  ["C1", "H", 601, 351, "Wait for continuous-playback readiness. B11 → release, failure or cancellation. Contains repeated checks plus C3. Gate prediction belongs to observation, not an added prebuffer duration.", "+..G"],
  ["C1.1", "W", 601, 352, "Read proxy readiness for the initial-start gate. Due, growth or settled report → progress response, possibly handed over. Observe reuses measured proxy, transit and page durations. No request workload forecast.", "+~~G"],
  ["C1.2", "D", 601, 353, "Evaluate readiness from the proxy response, subtitle state and browser buffer. Response and local choice → verdict. Reads ahead but release depends on proxy and subtitle checks. No independent seconds.", "+..G"],
  ["C1.3", "E", 601, 354, "Update the browser readiness model. Verdict → local readiness updated. Buffer and reserve used for cushion display. Does not yield frame time.", "+..N"],
  ["C1.4", "W", 601, 355, "Resume HLS loading at the buffered end after a four-second stall. No growth for 4000 ms (loading.js L8165) → resume at buffered end if allowed. Call span only. Browser loader and link, no future recovery cost.", "+−−N"],
  ["C1.5", "E", 601, 356, "Publish current download, transcode and readiness measurements. Waiting verdict → publish readings to overlay. Browser dispatch, no duration added.", "+..N"],
  ["C1.6", "W", 601, 357, "Wait for the next gate check. Pass ends → next start check. Observe uses cadence and measured answer costs. Timer target known, actual event-loop delay unknown.", "+~~G"],
  ["C2", "W", 600, 358, "Send buffered ranges, position and link samples. Buffer and link capture → report response. Epoch, revision, request streams and ranges enter demand. B2 on wire. Open answer work only, no future control releases.", "~~~G"],
  ["C3", "D", 601, 359, "Hold readiness until opening subtitle track is known. Pending required choice → released or replaced. Overlaps media. Sub term for cue work below, no extra hold duration. Off and ready skip.", "+..G"],
  ["S1.1", "E", 601, 365, "Record the requested position in loading state. Explicit seek or settled S0 → target recorded. Browser state, no price.", "+..D"],
  ["S1.2", "W", 601, 366, "Write the requested position to browser history. Target → history write. Browser thread before reset, no history service.", "+−−N"],
  ["S1.3", "E", 601, 367, "Reset the browser readiness model. Position set → old wait reset. Scope control, no price.", "+..D"],
  ["S1.4", "E", 601, 368, "Acquire the seek hold during live playback. Live seek → hold taken. Prevents premature play. Release is conditional, not a second span to add.", "+..D"],
  ["S1.5", "W", 601, 369, "Stop HLS loading. Hold → loader stop command returns. Cancels old demand. Does not measure completion of transport cancellation.", "+−−N"],
  ["B4.seek", "W", 601, 370, "Send the seek target to the proxy. Seek command → report accepted for current generation or failed. Control link. Report status and possible release after reply, no remaining acknowledgement service.", "+~~D"],
  ["S1.6", "W", 601, 371, "Restart HLS loading at the target. Target report path → restart load at target. Browser command only, fragments run afterwards. No loader restart service.", "+−−N"],
  ["S2.1", "W", 601, 372, "Read proxy readiness. Hold and current report → read progress or reuse answer. Observe models in-flight and retry cases by previous durations.", "+~~G"],
  ["S2.2", "D", 601, 373, "Decide whether the response is stale, ready or still waiting. Response → reject stale, fail, wait or release. Includes subtitle veto and request versus report order.", "+..G"],
  ["S2.3", "W", 601, 374, "Read browser buffer and calculate the wait estimate. Verdict → read buffered ahead. Measurement of stock in seconds, no service calculation here despite old label.", "+−−N"],
  ["S2.4", "E", 601, 375, "Update the browser readiness model. Accepted readiness → local model update, including subtitle override. No price.", "+..N"],
  ["S2.5", "E", 601, 376, "Publish transcode readings to the page. Current model → transcode publication. Browser dispatch, no estimate from speed alone.", "+..N"],
  ["S2.6", "W", 601, 377, "Wait for media arrival or the next readiness poll. Wait or failed read → first applicable media event, retry or timer. Observe predicts scheduled asks. Future event arrival and retry chain unknown.", "+~~G"],
  ["S2.7", "E", 601, 378, "Release the seek hold. Current release or cleanup → remove owned hold. Paused target can release without advancing. Other holds remain.", "+..D"],
  ["C4", "E", 601, 379, "Publish `PLAYBACK_READY` / `ADVANCING`. Ready signal → state transition permits play. Actual transition, no predicted transition latency or proof of a frame.", "+..D"],
  ["C5", "W", 601, 380, "Call `play()` and receive `playing`. Play call → promise settlement, playing separately stamped. External denial possible. Permission done or unknown. Neither promise nor playing is presentation.", "~−−D"],
  ["C6", "H", 601, 381, "Wait for first presented frame callback. Open uses playing → frame, seek uses original intent → frame. Emitted retrospectively on confirmation. Contains seek children and presentation tail.", "+..D"],
  ["C7", "D", 601, 382, "Check audio at the first advancing frame's media time. Frame sample → coverage and decoded-byte test at media time. Confirmation event only for success, missing audio prevents completion. No predicted decoder service.", "+..D"],
  ["R6", "E", 600, 383, "Record browser long tasks when supported. Supported observer → long task start and duration. Browser contention may overlap any page work. Not a queue or future service. Entry start and duration in ms.", "+..N"],
  ["P1", "H", 597, 389, "Resolve torrent and wait for ready state. Proxy source lookup → ready or outcome. May join existing W1. Retrospective per-source marks, not unique work per caller.", "+..N"],
  ["P2", "W", 597, 390, "Read container declarations through per-file queue. File queue entry → tracks, declarations or needs-ranges answer. Statement, cache, ranges, queuedMs and readMs. Missing bytes known in part. No count or service for later passes.", "+~−N"],
  ["P3", "W", 597, 391, "Build plan and select offered outputs. Plan request → selected tracks and offered outputs. May wait for declarations and probes, shares main thread. Measured codec costs guide choice, not plan completion.", "+−−N"],
  ["P4", "H", 597, 392, "Resolve demanded source ranges and publish priority map. Zones and revision → resolution pass returns. Multiple child ranges and asynchronous updates. Trace ends before obsolete revision check, not worker adoption.", "+..N"],
  ["P5", "W", 597, 393, "Read keyframe index for copied video. Copy path → keyframe statement satisfied, cached or blocked. Same queue as P2. Needed byte intervals possible, no remaining index traversal time.", "+~−N"],
  ["P6.v", "W", 598, 394, "Open picture output. Session POST → allocated picture output or reuse. P6.v generic route also matches unrelated commands. No isolated future allocation price.", "~−−N"],
  ["P6.a", "W", 598, 395, "Open separate soundtrack output. Separate rendition needed → created or failure, reuse can return earlier. Base session, track, consumer and mode. No predicted creation cost.", "+−−N"],
  ["P7.v", "W", 598, 396, "Plan picture encoder runs. Runnable outputs → one reconcile pass, stamped for each output. Proxy thread, not priced by Run.", "+−−N"],
  ["P7.a", "H", 598, 397, "Plan soundtrack encoder runs. Audio label on same reconcile interval as picture when co-planned. Output and session count identify participants. No second CPU charge.", "+..N"],
  ["P8.v", "W", 598, 398, "Admit and copy picture run input. Picture input request → admission and material preparation. Output, request, interval, attempts, bytes. Run models memory, header and deferred copy. Resolution retries and shared reuse incomplete.", "+~~G"],
  ["P8.a", "W", 598, 399, "Admit and copy soundtrack run input. Separate audio input request → material preparation. Own stretch, possible same source, shared memory and copy rate. Run overlap conditional on grant.", "+~~G"],
  ["P11.v", "W", 598, 400, "Publish closed picture piece. Closed picture → published piece by output and segment. Store and main thread. Production rate may absorb overhead, no publication prediction.", "+−−N"],
  ["P11.a", "W", 598, 401, "Publish closed soundtrack piece. Closed audio → published piece. Independent output, can precede picture. No residual store service.", "+−−N"],
  ["P13.v", "W", 600, 402, "Make picture init segment readable (fMP4). Picture init lookup → kept header, file read, derive from first usable piece or warming result. Bytes known for retained only. Link treats alternatives, no standalone read duration.", "+~−G"],
  ["P13.a", "W", 600, 403, "Make soundtrack init segment readable (fMP4). Audio init lookup → same alternatives on audio output. Parallel with media and picture. Nonretained size prevents demand estimate.", "+~−G"],
  ["P12.v", "W", 600, 404, "Serve and transfer picture bytes. Video request → local read, possible rewrite, channel send then B7 completion. P12 route plus requestId and path. Link predicts transfer, not all local service.", "~~~G"],
  ["P12.a", "W", 600, 405, "Serve and transfer soundtrack bytes. Audio request → local read and send. Same physical link, overlapping proxy work. Same bytes as B7.a, no second network charge.", "~~~G"],
  ["P14", "W", 601, 406, "Compute playback readiness forecast. Current progress → readiness or refusal. Session and consumer, P14 route and inner span. Observe estimates next computation by elapsed cost. Safe forecasts playback, not CPU time.", "+~~G"],
  ["P15", "R", 596, 407, "Emit early-estimate revision. Retired early numeric revision. File and source snapshots only. No current P15 producer or first-frame point.", "−..."],
  ["X1", "W", 597, 408, "Run ffprobe for unrecognised container. Probe statement when native information insufficient → result or missing ranges. File queue and child CPU. Statement timing does not isolate process start or remaining packets.", "+~−N"],
  ["F1.v", "W", 598, 409, "Hand first picture input bytes to FFmpeg. Picture run input start → first recorded bytes. Run token, file and bytes. Run uses residual opening estimate, not time specifically to first byte.", "+~~G"],
  ["F1.a", "W", 598, 410, "Hand first soundtrack input bytes to FFmpeg. Audio-only start → first input bytes. Own opening measurement or calibration, overlaps deferred copy. No F1-specific deadline.", "+~~G"],
  ["F2.v", "W", 598, 411, "Produce first picture segment. First input → first safe picture piece closed or run ended. Run predicts production completion from remaining media and resource service, not a separately additive F2 span.", "+~+G"],
  ["F2.a", "W", 598, 412, "Produce first soundtrack segment. First audio input → first safe audio piece closed or exit. Run uses separate work, subject to same active processor set. No second startup charge.", "+~+G"],
  ["W1", "H", 597, 418, "Add source through ready torrent. Add request → ready or failed. Worker owns discovery, metadata and local verification, which may overlap. No composite add price.", "+..N"],
  ["W2", "W", 597, 419, "Start peer discovery. Start discovery → method returns or settles. May precede W3 or overlap existing contacts. No future startup work measurement.", "+−−N"],
  ["W3", "X", 597, 420, "Connect to peers and complete handshakes after discovery. Discovery → first wire or already connected. Peer events, no distribution of time to a usable supplier. External on cold swarm.", "+−−N"],
  ["W4", "X", 597, 421, "Receive magnet metadata from peers. Magnet and peer → metadata available. Torrent with metadata records already-available. No remaining handshake or remote metadata service.", "+−−N"],
  ["W5", "W", 597, 422, "Verify stored pieces. Stored-piece check → verification callback or skipped. Disk and worker CPU, may overlap discovery. Held pieces affect Source, no verification queue price.", "+−−N"],
  ["W6", "W", 597, 423, "Publish store-ready state. Store callback entry → return or settlement. Local readiness, not proof of first peer or file. No future callback cost.", "+−−N"],
  ["W7", "W", 598, 424, "Apply priority-map piece selection. Priority map received → selections applied or rejected. File and outcome. Changes order feeding Source, no execution price.", "+−−N"],
  ["W8", "W", 598, 425, "Request, receive and verify pieces. First recorded ask per piece → verified. Piece, offsets, length, asks, peers, repeats and slowest block. Source prices outstanding whole pieces at measured supply, not per-peer retries or hash service.", "+~~G"],
  ["W9", "W", 598, 426, "Write verified bytes and report readable ranges. Store put → callback plus separate readable event. Piece, bytes and reason. May overlap W8. Residence affects Source, no distinct remaining write service.", "+~−G"],
  ["W10", "W", 598, 427, "Return file statistics and arrival forecast. Stats request → source facts and arrival plan or pending. Revision, file and forecast flag. Source uses planned dates and rates, not time to return the statistics.", "+~−G"],
  ["S0", "W", 601, 433, "Native seek → last timer settles or is superseded. Report residual = max(0,due−now), not message latency. Can run entirely after prepared presentation. Explicit player seeks bypass it.", "+~~D"],
  ["P4.1", "W", 597, 434, "Required segment range resolution → mapped or blocked. Resolution, pass, revision, output and segment. Range prices only compatible merging, not lookup, packet walk or queued reads.", "+~~N"],
  ["C6a", "W", 601, 435, "Seek playing mark → canonical frame if ordered. Child of C6, sometimes absent. No remaining service, even with buffered tracks.", "+−−D"],
  ["Magnet", "W", 597, 441, "Magnet action → source key, remote contents and file identity. W4 can dominate. Original start restored only once selection known, no earlier frame facts.", "~−−N"],
  ["Signal", "W", 597, 442, "Offer forwarded → proxy peer answers and accepts channels. Session prefix, proxy log clock, no single cross-host span. Nested in A2, not a second connection.", "~−−N"],
  ["FilesRetry", "W", 597, 443, "Pending contents reply → next ask after configured 2000 ms. Browser timer overlaps worker. Next result and number of waits unknown.", "~~−N"],
  ["PlanWait", "W", 597, 444, "waitForReady path → server finishes plan. Parent route observed. Residual queue and dependency wakes not extrapolated. Inside A12.", "~−−N"],
  ["AudioList", "W", 600, 445, "Pending inventory → refreshed list or abort, repeated reads. Decides whether sound required. Unknown list blocks proof even if video ranges cover.", "~−−D"],
  ["AudioChange", "W", 600, 446, "Change audio → matching buffer and hold release or player rebuild. May reuse video. Replacement suppresses old audio. No dedicated time from every switch.", "~−−D"],
  ["Quality", "W", 600, 447, "Change height → preparation and switch when allowed. Overlaps playback unless it interrupts. No independent quality action at composer entry.", "~−−N"],
  ["Recovery", "H", 597, 448, "Lost transport → restate, keep player or reopen. Old work may survive, revisions can change. Backoff and remaining reconnect path unknown.", "~..N"],
  ["SessionRetry", "W", 600, 449, "Retryable warming reply → delayed allocation retry inside B1. Backoff known per attempt, no future count or schedule.", "~~−N"],
  ["PlaylistRetry", "W", 600, 450, "Pending, incomplete or retryable playlist → next poll. Uses reply delay or attempt-based wait while production proceeds. No residual retry term.", "~~−N"],
  ["Demand", "W", 600, 451, "Browser stream and request snapshot → release class or missing demand. Epoch, generation, request, received bytes and stream state. Link handles known order and limits, not every future loader wake.", "+~~G"],
  ["Abort", "E", 596, 452, "Seek replacement, error or cancellation → stop pending request and retire frame scope. No completion price. Already transmitted bytes can still consume capacity.", "~..D"],
  ["HTTP", "W", 600, 458, "Locally forwarded request → route, serialization and headers. Operation, requestId, path, status. Shared event loop, measured inside surrounding request. No separate future serialization service.", "~−−N"],
  ["ReadQueue", "W", 597, 459, "Queued statement → dispatch → read complete. Request, statement, cache, queuedMs and readMs. Child of P2/P5/X1, no release schedule from actual backlog.", "+~−N"],
  ["P4.2", "E", 597, 460, "Missing forecast input → blocked or changed reason. Source, output, segment, range count. Diagnostic transition, no predicted unblock.", "+..N"],
  ["Merge", "W", 597, 461, "Known input ranges → merged intervals for this file, pass and segment. Range uses count and matching capture when available. Linked record shows unsupported case, not a successful fit.", "~++N"],
  ["Memory", "D", 598, 462, "Claim → granted or waits for release. Ledger and holds constrain Run. Grant time from scheduled releases, no bytes-per-second charge for memory.", "~..G"],
  ["Header", "W", 598, 463, "Original-copy claim → header available. Run charges header bytes at shared copy capacity before opening. Only when split and service known.", "~++G"],
  ["Stretch", "W", 598, 464, "Deferred bytes copied while run opens → usable input. Shared store can retain overlap. Run residual by admitted copy and rate, no exact cross-stretch reuse guarantee.", "~~~G"],
  ["Open", "W", 598, 465, "New child start → processing service available. Run uses measured or inferred open less active time, not an observed internal decoder-ready mark. F1/F2 overlap.", "~~~G"],
  ["Stopped", "D", 598, 466, "Stopped live run encountered → refusal until another forecast. No priced restart. Paused input and missing bytes are not zero work.", "~..G"],
  ["FileRead", "W", 600, 467, "Made segment → locate and read file. Session, filename, bytes, wall, CPU, runnable and idle ms. Competes with W9 and P2. Link cannot isolate disk latency.", "+~−N"],
  ["Rewrite", "W", 600, 468, "Bytes → validate tracks, strip init if needed and correct timestamps. CPU and retained init before delivery. Only enclosing read/response and failure evidence.", "~−−N"],
  ["Drain", "W", 600, 469, "Loopback body read → send, channel drain and queue. requestId, bytes and component ms. Replay prices observed payload throughput, no independent future drain.", "+~~G"],
  ["SubPackets", "W", 601, 475, "Required embedded selection → packet list available. File and track, step and missing packets. Unknown before list. Shares file queue and worker supply.", "~~−G"],
  ["SubCues", "W", 601, 476, "Located subtitle packets → cues read. Sub uses missing count, ranges and scoped packets/s when present. Example records lack of input. No independent allocation with video.", "~+~G"],
  ["SubDelivery", "W", 601, 477, "Selected track → seed and incremental cue pushes, local installation. Track and counts. Concurrent path. Actual visual cue paint is not the proxy readiness condition.", "~−−N"],
  ["SubVeto", "D", 601, 478, "Local subtitle report → matching readiness or choice off. Browser veto can extend hold. Proxy cue finish alone does not clear a stale choice.", "+..G"],
  ["ProgressPoll", "W", 601, 479, "Session → background responses before metadata, possible handoff to C1. Observe measures response durations. Rate of the polling loop is not media service.", "~~~G"],
  ["Stored", "D", 601, 480, "Same inputs and sufficient storage → age positive retained delay until expiry, else recompute. Snapshot life logged. Example is end of retention, not proof of reuse.", "~..G"],
  ["Busy", "E", 601, 481, "Concurrent progress for one generation → forecast-running instead of duplicate run. No new sample or priced drain.", "~..G"],
  ["Age", "D", 596, 482, "Send, capture, prepare and receive → delay age interval. Browser and proxy durations compared within each clock. Used for Observe, not a duration to add.", "+..G"],
  ["Observe", "W", 601, 483, "State and cadence → forecast of release observation, measured again on release. Observe uses past service durations, not independent workload. Bounded gate input.", "+~~D"],
  ["Safe", "D", 601, 484, "All remaining track deadlines, origin coverage, storage and required captions → start decision. Safe and Sub, not an additive operation or a frame.", "+..G"],
  ["Support", "E", 601, 485, "Fresh result → asynchronous first-fragment support or reasons. Scenario count, session and consumer. Diagnostic distribution only, no endpoint consumption.", "+..N"],
  ["Permission", "X", 601, 491, "Play permitted, viewer pause or policy block → grant or external wait. Scope and state. No external duration. Pause may be followed by same-action observation.", "+−−D"],
  ["Decode", "W", 601, 492, "Buffered media → decoded video and required audio evidence. Counter and coverage, no remaining decode work or future rate. Audio bytes are cumulative.", "~~−D"],
  ["Present", "W", 601, 493, "Frame eligible → browser callback with advancing candidate. Media timestamp, presented count, callback time. No presentation service input.", "~−−D"],
  ["Confirm", "D", 601, 494, "Candidate → advancing confirmation, preserve earlier mark except first advance from paused target. frameAt and confirmedAt. Not another duration after the canonical frame.", "+..D"],
  ["Compose", "D", 601, 495, "Current action facts → Frame bounds or first failing reason. Pure join exists. Live presentation is unknown on every invocation.", "+..D"],
  ["Render", "W", 601, 496, "Endpoint → text change and numeric render log if any. UI thread. Raw seconds and label on change, no proof of visible paint, deadline or expiry. Log also carries overlay sequence, reason and render ms.", "~−−N"],
  ["Outcome", "E", 601, 497, "First frame → local event and observation log when identity exists. Consumer, generation, wait and elapsedMs. Evaluation only, no per-job prediction join.", "+..N"],
  ["Webseed", "W", 597, 498, "Advertised direct file URL → range probe, native load/play and readiness, then possible proxy retries. Separate from A17. No HLS audio inventory or dedicated joint price on this direct branch.", "~−−N"],
  ["FileChoice", "E", 596, 499, "File selected → attempt start, preserve original single-file origin. UI wait counter may restart independently. No extra duration.", "+..D"],
  ["HlsCancel", "W", 600, 500, "Retryable response or failed load → abort, replacement or refusal. Open request ID and generation distinguish attempts. No service for a future retry chain.", "~−−N"],
  ["SeekHold", "H", 601, 501, "S1 issued → S2 returns or cancels. Includes all repeated observations. Paused target can release the hold before an advancing frame.", "+..D"],
  ["StartReport", "W", 601, 502, "Readiness response → optional supply read and local evaluation. Same page and network. Inside Observe page time, no separate workload.", "~~~G"],
  ["SeekSupply", "W", 601, 503, "Waiting seek verdict → optional stats and publication. Can defer next ask, skipped on release. No independent scheduled service.", "~~~G"],
  ["PacketWalk", "W", 598, 504, "Packet input → lock wait and track reads. Counts, bytes and lockMs in input breakdown. Zero reads in example, no future traversal model.", "~~−N"],
  ["SeekCommand", "H", 601, 505, "Position chosen → S1 command ends, containing stop, report and restart where applicable. Independent S2 hold can continue.", "+..D"],
  ["Visibility", "W", 601, 506, "Action blocks → waiting state and overlay text visible if shown. State transition or delayed notice, no paint timestamp. May start after prepared frame.", "~−−N"],
  ["MediaList", "W", 600, 512, "Known duration and published grid → synthetic media playlist at output creation. Otherwise the physical playlist has to arrive. Proxy thread, part of allocation. Bytes can enter Link later. No construction service.", "~−−N"],
  ["MasterList", "W", 600, 513, "Variant and viewer-specific audio choices → master text before B5 can parse it. Shared proxy thread. Reusing the media list does not construct the master. No service.", "~−−N"],
  ["AudioClock", "D", 600, 514, "Audio arrives before first picture timestamps → audio demux can start when picture timing exists. Link removes delivered bytes. Page lacks a named picture timestamp predecessor.", "~..G"],
  ["FrameScope", "E", 596, 515, "Optional action query before a deferred read → current file, source or active contribution after ownership checks. No independent service time or frame point. The paired browser change was outside main at the cut.", "+..N"],
];

// Source anchors are published producer/schema revisions, not installation claims.
const proxy = "torrent-tv/proxy@09987f246a7f3";
const server = "torrent-tv/server@cdd357b69b0c";
const openingAnchor = `${proxy}:contract/actual-trace.js#OPENING_ROW_IDS`;
const deliveryAnchor = `${proxy}:contract/delivery-trace.js#DELIVERY_ROW_IDS`;
const requestAnchor = `${server}:public/domain/wait-trace.js#processForRequest`;
const actionAnchor = `${server}:public/domain/actual-action-trace.js`;
const workAnchor = `${proxy}:utils/work-trace.js`;

const openingRows = new Set(OPENING_ROW_IDS);
const deliveryRows = new Set(DELIVERY_ROW_IDS);
const openingOwners = row => ["browser", "proxy", "worker", "relay"].filter(owner => ownsOpeningRow(owner, row));
// Browser/proxy shared row registrations and proxy-only row registrations in
// contract/delivery-trace.js. Delivery replay resolves individual witnesses.
const sharedDelivery = new Set(["B1", "B2", "B4.alloc", "C2", "Demand", "Drain"]);
const proxyDelivery = new Set(["P13.v", "P13.a", "P12.v", "P12.a", "HTTP", "FileRead", "Rewrite", "MediaList", "MasterList"]);

// Keep the event vocabulary and exact row/owner discriminator from the
// released registries. A browser state describing remote work is an
// observation, not an authority to complete the remote operation.
const openingEvents = ["opening-op", "opening-link", "opening-work", "opening-state", "opening-retry", "opening-witness"];
const openingStageSelectors = key => {
  const owners = openingOwners(key);
  const remote = owners.filter(owner => owner === "proxy" || owner === "worker");
  return [
    { row: key, event: openingEvents, owner: owners, identity: ["incarnation", "row"] },
    ...remote.length ? [{ row: key, event: ["opening-range", "opening-cache"], owner: remote, identity: ["incarnation", "op", "resource"] }] : [],
    ...owners.includes("browser") ? [] : [{ row: key, event: ["opening-state"], owner: ["browser"],
      state: ["unknown", "not-released", "blocked"], identity: ["scope"] }]
  ];
};
const deliveryKinds = new Map([
  ["B1", "allocation output-new output-reused output-joined"], ["B2", "progress-poll progress-adopted"],
  ["B3", "playlist-poll playlist-valid master-only"], ["B4.alloc", "allocation-seek position"],
  ["B5", "manifest level-playlist loader-gate body-validated parse-playlist"],
  ["B6.v", "level-playlist init-map loader-gate body-validated page-retained parse-playlist"],
  ["B6.a.p", "audio-playlist loader-gate body-validated parse-playlist"], ["B6.a.i", "init-map loader-gate body-validated page-retained"],
  ["B7.v B7.a", "fragment loader-gate body-validated page-retained"], ["B8.v B8.a", "parse-dispatch parse-result parse-bound"],
  ["B9", "codec-announced buffer-created buffer-attached buffer-retired"], ["B10.v B10.a B12.v B12.a", "append-init append-media append-flush"],
  ["B11", "metadata"], ["C2", "report-capture report-published replica-wire report-adopted"], ["R6", "long-task"],
  ["AudioList", "inventory"], ["AudioChange", "soundtrack"], ["Quality", "picture-quality"],
  ["SessionRetry PlaylistRetry HlsCancel", "retry-timer retry-dispatch loader-cancel loader-refusal"],
  ["Demand", "demand-snapshot demand-release"], ["P13.v P13.a", "init-lookup init-file init-derived init-retained"],
  ["P12.v P12.a", "fragment-route fragment-held fragment-ready file-released"],
  ["HTTP", "direct-http in-process loopback handler serialize headers local-eof"], ["FileRead", "locate read-stream read-file read-held"],
  ["Rewrite", "strip-init judge rewrite passthrough"], ["MediaList", "build-media list-retained list-physical"],
  ["MasterList", "build-master master-check list-retained list-physical"],
  ["Drain", "request-dispatch request-intake response-ready producer-wait reader-wait native-send native-ambiguous backpressure low-water response-receive done-marker transfer-accepted transfer-cancelled"],
  ["AudioClock", "missing-picture-clock clock-available clock-consumed clock-retained"]
].flatMap(([group, kinds]) => group.split(" ").map(key => [key, kinds.split(" ")])));
const deliveryKindsFor = (key, version) => key === "B6.a.p" && playlistRetentionForContract(version) ?
  [...deliveryKinds.get(key), "playlist-retained"] : deliveryKinds.get(key);
const deliveryOwners = key => sharedDelivery.has(key) ? ["browser", "proxy"] : proxyDelivery.has(key) ? ["proxy"] : ["browser"];
const deliverySelector = key => ({ event: ["delivery-edge"], row: key, kind: deliveryKinds.get(key),
  owner: deliveryOwners(key), identity: ["incarnation", "op"] });
const actionSelectors = new Map([
  ["A0", [{ event: ["input", "action"], owner: ["browser"], identity: ["page", "action", "revision"] }]],
  ["Abort", [{ event: ["action"], phase: ["end"], outcome: ["cancelled", "superseded"], owner: ["browser"], identity: ["page", "action", "revision"] }]],
  ["Age", [{ event: ["clock"], owner: ["browser"], identity: ["page", "action", "revision", "request", "epoch"] }]],
  ["FileChoice", [{ event: ["input", "action"], kind: ["playlist"], owner: ["browser"], identity: ["page", "action", "revision"] }]],
  ["FrameScope", [
    { event: ["identity"], owner: ["browser"], same: ["request", "frameScope"], identity: ["page", "action", "revision", "request", "frameScope"] },
    { event: ["identity"], owner: ["browser"], relation: ["frameScope"], same: ["request", "value"], identity: ["page", "action", "revision", "request"] },
    { event: ["clock"], owner: ["browser"], identity: ["page", "action", "revision", "request", "seekId"], requires: "exact-prior-frame-scope-query" }
  ]]
]);

export function isFrameScopeQuery(record) {
  return record.event === "identity" && record.producer === "browser" && record.page === record.incarnation && record.request !== undefined &&
    (record.frameScope === record.request || record.relation === "frameScope" && record.value === record.request);
}

function workOwners(row) {
  if (row === "W7" || row === "W9") return ["worker", "proxy"];
  return row.startsWith("W") ? ["worker"] : ["proxy"];
}

function mapping(key, producerIssue) {
  if (key === "P15") return { status: "retired", retirement: "audit: early numeric revision", selectors: [], anchor: null };
  if (key === "SessionRetry") return { status: "retired", retirement: "#574; 43cb2287 removed the typed producer", selectors: [], anchor: deliveryAnchor };
  if (producerIssue === 596) return { status: "current", anchor: actionAnchor, selectors: actionSelectors.get(key), policy: "identity or observed action disposition; not a playback frame proof" };
  if (producerIssue === 597) return {
    status: "current", anchor: openingAnchor, requestAnchor, selectors: openingStageSelectors(key),
    policy: "validate exact owner, scoped operation and focused opening proof; remote blocked or unknown state is a witness, not owner completion"
  };
  if (producerIssue === 598) return {
    status: "current", anchor: workAnchor, selectors: [{ event: ["job"], process: key, owner: workOwners(key) },
      { event: ["work-link"], relation: ["label"], value: key, owner: workOwners(key) }],
    policy: "join authoritative incarnation and job for work-service/range/claim/member/quantity; preserve shared work and explicit units"
  };
  if (producerIssue === 600) return {
    status: "current", anchor: deliveryAnchor, selectors: [deliverySelector(key)],
    policy: "exact delivery scope/operation/phase, track or item, request and predecessor, not generic HTTP envelope"
  };
  // #601 is not yet a released typed producer. Existing action/lifecycle and
  // request envelopes are witnesses for activation; never stand in for its
  // release/selection/presentation proof. The final field gate stays open.
  return { status: "blocked-by-version", anchor: null, blockedBy: 601, selectors: [],
    policy: "require the independently activated occurrence; accept no synthesized #601 completion" };
}

// The observation vocabulary is versioned independently of the historical
// opening and delivery registries. Selectors are also the reverse map: each
// admitted phase either witnesses these exact boundaries or is supporting only.
const readinessProxy = "torrent-tv/proxy@b2a6e8689c0d:services/server/ViewerRequests.js";
const readinessBrowser = "torrent-tv/server@8e5ef13f4f65:public/";
const readinessRequest = `${readinessBrowser}domain/actual-action-trace.js`;
const readinessGate = `${readinessBrowser}domain/readiness-observation.js`;
const subtitleBrowser = `${readinessBrowser}components/loading/SubtitlePlayback.js`;
const subtitleProxy = "torrent-tv/proxy@b2a6e8689c0d:services/media/SubtitleOrchestrator.js";
const subtitleIndex = "torrent-tv/proxy@b2a6e8689c0d:services/server/PreparationReads.js";
const loadingBrowser = `${readinessBrowser}components/loading/loading.js`;
const pictureBrowser = `${readinessBrowser}domain/picture-holds.js`;
const frameBrowser = `${readinessBrowser}domain/first-advancing-frame.js`;
const displayBrowser = `${readinessBrowser}components/waiting/waiting.js`;
const selector = (event, owner, phase, anchor, fields = {}) => ({
  event: [event], owner: [owner], phase: phase.split(" "), anchor,
  identity: ["page", "action", "revision", "consumer", "seekId", "incarnation"], ...fields
});
const readiness = (phase, anchor, fields = {}) => selector("readiness-observation", "browser", phase, anchor,
  { identity: ["page", "action", "revision", "consumer", "seekId", "incarnation", "request", "gate"], ...fields });
const proxyReadiness = phase => selector("readiness-observation", "proxy", phase, readinessProxy,
  { identity: ["page", "action", "revision", "consumer", "seekId", "incarnation", "request", "result"] });
const subtitle = (owner, phase, anchor) => selector("subtitle-observation", owner, phase, anchor,
  { identity: ["page", "action", "revision", "consumer", "seekId", "incarnation", "request", "track", "selection"] });
const frame = (phase, anchor, fields = {}) => selector("frame-observation", "browser", phase, anchor, fields);
const display = selector("display-observation", "browser", "rendered cleared unshown miss", displayBrowser,
  { identity: ["page", "action", "revision", "consumer", "seekId", "incarnation", "forecastRevision", "overlaySequence"] });
const gateRequest = gate => readiness("requested received ended", readinessRequest,
  { gate: [gate], implicitGate: true, requiredFields: ["request"] });
const evaluated = gate => readiness("evaluated", readinessRequest, { gate: [gate], requiredFields: ["request", "verdict"] });
const nextAsk = gate => readiness("scheduled woken", readinessGate, { gate: [gate] });
const gateRelease = gate => readiness("released", readinessGate, { gate: [gate], outcome: ["released"] });
const seekHold = states => frame("hold", pictureBrowser, { actionKind: ["seek"], state: states.split(" "), holdOwner: "seek" });
const observationSelectors = new Map([
  ["A14", [subtitle("browser", "selection", subtitleBrowser)]],
  ["Age", [readiness("received", readinessRequest, { anyField: ["proxyMs", "transitMs", "statedAgeMinMs", "statedAgeMaxMs"] })]],
  ["C1", [gateRelease("start")]],
  ["C1.1", [gateRequest("start")]],
  ["C1.2", [evaluated("start")]],
  ["C1.6", [nextAsk("start")]],
  ["C3", [subtitle("browser", "veto", subtitleBrowser)]],
  ["S1.1", [frame("intent", loadingBrowser, { actionKind: ["seek"] })]],
  ["S1.4", [seekHold("taken skipped")]],
  ["S1.5", [frame("loader-stop", loadingBrowser, { actionKind: ["seek"] })]],
  ["S1.6", [frame("loader-restart", loadingBrowser, { actionKind: ["seek"] })]],
  ["B4.seek", [frame("report-scheduled report-woken report-dispatched report-acknowledged report-skipped", loadingBrowser,
    { actionKind: ["seek"] })]],
  ["S2.1", [gateRequest("seek")]],
  ["S2.2", [evaluated("seek")]],
  ["S2.6", [nextAsk("seek")]],
  ["S2.7", [gateRelease("seek"), seekHold("released superseded")]],
  ["C4", [frame("permission", loadingBrowser, { state: ["ready-signal"] })]],
  ["C5", [frame("play", `${readinessBrowser}components/player/player.js`, { state: ["called", "fulfilled", "rejected"] }),
    frame("playing", loadingBrowser)]],
  ["C6", [frame("candidate", frameBrowser)]],
  ["C6a", [frame("playing", loadingBrowser, { actionKind: ["seek"] })]],
  ["C7", [frame("confirmed", loadingBrowser)]],
  ["P14", [proxyReadiness("computed failed stale")]],
  ["SubPackets", [subtitle("proxy", "list index-pending", subtitleProxy), subtitle("proxy", "index-pending", subtitleIndex)]],
  ["SubCues", [subtitle("proxy", "missing read failed", subtitleProxy)]],
  ["SubDelivery", [subtitle("proxy", "published unchanged rejected stale", subtitleProxy),
    subtitle("browser", "installed", subtitleBrowser)]],
  ["SubVeto", [subtitle("browser", "veto", subtitleBrowser)]],
  ["Stored", [proxyReadiness("retained")]],
  ["Busy", [proxyReadiness("running")]],
  ["Observe", [gateRelease("start"), gateRelease("seek")]],
  ["Safe", [evaluated("start"), evaluated("seek")]],
  ["Permission", [frame("permission", loadingBrowser, { state: ["pending", "granted", "external"] })]],
  ["Decode", [frame("callback", frameBrowser)]],
  ["Present", [frame("candidate", frameBrowser)]],
  ["Confirm", [frame("confirmed", loadingBrowser)]],
  ["Compose", [frame("confirmed", loadingBrowser)]],
  ["Render", [display]],
  ["Outcome", [selector("action", "browser", "end", readinessRequest)]],
  ["SeekHold", [seekHold("taken released superseded skipped")]],
  ["SeekCommand", [frame("seek-command", loadingBrowser, { actionKind: ["seek"], state: ["started", "ended"] })]],
  ["Visibility", [display]]
]);

function matchesObservation(record, selector, actionKind) {
  if (!selector.event.includes(record.event) || !selector.owner.includes(record.producer) || !selector.phase.includes(record.phase)) return false;
  if (selector.actionKind && actionKind !== undefined && !selector.actionKind.includes(actionKind)) return false;
  if (selector.holdOwner === "seek" && !/^seek(?:-\d+)?$/.test(record.owner ?? "")) return false;
  if (selector.state && !selector.state.includes(record.state) || selector.outcome && !selector.outcome.includes(record.outcome)) return false;
  if (selector.requiredFields?.some(field => record[field] === undefined) ||
    selector.anyField && !selector.anyField.some(field => record[field] !== undefined)) return false;
  if (selector.gate) {
    // Request/receipt transport facts have no gate; selection is made from
    // the immutable action kind. Gate-specific facts carry their own gate.
    const gate = record.gate ?? (selector.implicitGate && actionKind !== undefined ? actionKind === "seek" ? "seek" : "start" : undefined);
    if (gate === undefined) return Boolean(selector.implicitGate && actionKind === undefined);
    if (!selector.gate.includes(gate)) return false;
    if (actionKind !== undefined && gate !== (actionKind === "seek" ? "seek" : "start")) return false;
  }
  return true;
}

const observationRows = (record, actionKind) => [...observationSelectors].filter(([, selectors]) =>
  selectors.some(rule => matchesObservation(record, rule, actionKind))).map(([key]) => key);

function occurrence(producerIssue) {
  if (producerIssue === 596) return { identity: ["page", "action", "revision"], due: "matching action disposition" };
  if (producerIssue === 597) return { identity: ["page", "action", "revision", "attempt", "generation", "owner", "op", "resource"],
    due: "adopted downstream stage or terminal obligation; unresolved intervening decision does not exclude it" };
  if (producerIssue === 598) return { identity: ["page", "action", "revision", "owner", "job", "resource", "output", "run", "segment"],
    due: "matching independent physical demand; shared owner may outlive demand" };
  if (producerIssue === 600) return { identity: ["page", "action", "revision", "generation", "owner", "op", "request", "track", "item", "buffer"],
    due: "matching independent selected delivery item/route and downstream disposition" };
  return { identity: ["page", "action", "revision", "generation", "selection", "track", "seekId"],
    due: "matching action and control/selection/release decision, not a later revision" };
}

// Store the historical basis separately from the computation. Activation in
// the checker uses admitted independent scenario and decision witnesses.
const rows = audit.map(([key, type, producerIssue, auditLine, boundary, baseline], index) => {
  const producer = mapping(key, producerIssue);
  return {
    key, id: key.startsWith("B4.") ? "B4" : key, group: index < 121 ? "original" : "supplement", type, producerIssue,
    mapping: producer,
    verification: { required: `${key}:required`, excluded: `${key}:excluded-or-unavailable` },
    activation: { basis: boundary, policy: "independent setup, upstream/disposition witness or sibling decision; never target occurrence alone" },
    occurrence: occurrence(producerIssue), auditLine, baseline
  };
});
export const inventory = { rows, extensions: [] };
export const rowsByKey = new Map(rows.map(row => [row.key, row]));

// Intake validates the original published historical wire dictionary before
// this projection. No version string revives a row in the current dictionary.
export function inventoryForContract(contractVersion) {
  if (readinessObservationsForContract(contractVersion)) {
    return { ...inventory, rows: inventory.rows.map(row => {
      if (row.key === "B6.a.p" && playlistRetentionForContract(contractVersion)) return { ...row,
        mapping: { ...row.mapping, anchor: "torrent-tv/proxy@7ee489221402:contract/delivery-trace.js#DELIVERY_ROW_IDS",
          selectors: row.mapping.selectors.map(rule => ({ ...rule, kind: deliveryKindsFor(row.key, contractVersion) })) } };
      const selectors = observationSelectors.get(row.key);
      if (row.producerIssue !== 601 && !selectors) return row;
      if (row.producerIssue !== 601) return { ...row, mapping: { ...row.mapping, selectors: [...row.mapping.selectors, ...selectors] } };
      return { ...row, occurrence: { ...row.occurrence, identity: [...new Set(selectors?.flatMap(rule => rule.identity) ?? row.occurrence.identity)] },
        mapping: selectors ? { status: "current", anchor: selectors[0].anchor, selectors,
        policy: "exact published observation scope; evidence is not a prediction or physical service" } :
        { status: "unavailable", anchor: null, selectors: [], policy: "no independent typed producer boundary in 0.18.1" } };
    }) };
  }
  if (contractAdapter(contractVersion) !== "session-retry") return inventory;
  return { ...inventory, rows: inventory.rows.map(row => row.key === "SessionRetry" ? {
    ...row, mapping: { ...row.mapping, status: "historical", anchor: "torrent-tv/proxy@contract-v0.15.0:contract/delivery-trace.js#DELIVERY_ROW_IDS",
      selectors: [deliverySelector(row.key)], policy: "pre-#574 published typed evidence only" }
  } : row) };
}

// Actual v2 generic request names are produced by processForRequest or the
// explicit A11 override. Some envelopes (B6, B7, request) have no exact item
// coordinate. They are non-operation witnesses, never a guess at v/a.
const browserRequestNames = new Set(["A2.1", "A4", "A5", "A6", "A11", "A12", "A13", "A14"]);
const browserEnvelopeNames = new Set(["B1", "B3", "B6", "B7", "P14", "request"]);
const proxyEnvelopeNames = new Set(["P12", "P14", "request"]);

function rowsForProcess(process, owner) {
  const row = rowsByKey.get(process);
  if (row?.producerIssue === 598 && workOwners(process).includes(owner)) return [process];
  // Retrospective runs are genuine physical owner observations. A generic P3
  // (plan) or W1 (source acquisition) still needs a scoped opening proof.
  if (openingRows.has(process) && ownsOpeningRow(owner, process)) return [process];
  if (owner === "browser" && browserRequestNames.has(process)) return [process];
  if (owner === "browser" && browserEnvelopeNames.has(process) || owner === "proxy" && proxyEnvelopeNames.has(process)) return [];
  return null;
}

/**
 * Reverse map for a wire record admitted by validateActualTrace.
 * null means an unknown variant; [] is an explicit non-operation role.
 * Job-associated counters, samples, claims and dependency edges are joined
 * via the physical job index and must not clone work onto every possible row.
 */
export function recordRows(record, contractVersion, actionKind = undefined, subtitleProvenance = subtitleProvenanceForContract(contractVersion), nativeCheckpoints = nativeCheckpointsForContract(contractVersion)) {
  const { event, producer, row, phase, kind, outcome } = record;
  if (typeof event !== "string") return null;
  const observations = readinessObservationsForContract(contractVersion);
  if (event === "clock-witness") return clockWitnessesForContract(contractVersion) ? [] : null;
  if (event === "subtitle-publication") return subtitleProvenance ? [] : null;
  if (event === "capture-checkpoint") return nativeCheckpoints ? [] : null;
  // Model records are capture metadata, not observations of the named row.
  if (FORECAST_PREDICTION_EVENTS.includes(event)) return forecastPredictionsForContract(contractVersion) ? [] : null;
  if (subtitleProvenance && event === "subtitle-observation" && phase === "selection" && record.reason === "inherited") return [];
  if (OBSERVATION_EVENTS.has(event)) return observations ? observationRows(record, actionKind) : null;
  if (event === "opening-cut" || event === "delivery-cut") return [];
  if (event.startsWith("opening-")) return openingRows.has(row) ? [row] : null;
  if (event === "delivery-edge" && kind === "playlist-retained") return row === "B6.a.p" && playlistRetentionForContract(contractVersion) ? [row] : null;
  if (event === "delivery-edge") return deliveryRows.has(row) ||
    row === "SessionRetry" && contractAdapter(contractVersion) === "session-retry" ? [row] : null;
  if (event === "input" || event === "action") {
    const keys = ["A0"];
    if (kind === "playlist") keys.push("FileChoice");
    if (phase === "end" && ["cancelled", "superseded"].includes(outcome)) keys.push("Abort");
    if (observations && event === "action") keys.push(...observationRows(record, actionKind));
    return keys;
  }
  if (event === "clock") return ["Age"];
  if (event === "identity") return isFrameScopeQuery(record) ? ["FrameScope"] : [];
  if (event === "job") return rowsForProcess(record.process, producer);
  if (event === "work-link" && record.relation === "label") return rowsForProcess(record.value, producer);
  switch (event) {
    // Capture closure and loss; identity and exact physical joins; observed
    // delivery ranges/counters are supporting evidence, not new requirements.
    case "stream":
    case "loss":
    case "discontinuity":
    case "dependency":
    case "cache":
    case "quantity":
    case "work-link":
    case "work-range":
    case "work-claim":
    case "work-member":
    case "work-service":
    case "delivery-counter":
    case "delivery-range":
      return [];
    default:
      return null;
  }
}

// A registry mismatch is an explicit checker defect, not silently off-path.
export function orphanRequirements(contractVersion) {
  const context = inventoryForContract(contractVersion);
  const opening = context.rows.filter(row => row.producerIssue === 597).map(row => row.key);
  const delivery = context.rows.filter(row => row.producerIssue === 600 && row.mapping.status !== "retired").map(row => row.key);
  const expectedDelivery = [...DELIVERY_ROW_IDS, ...(contractAdapter(contractVersion) === "session-retry" ? ["SessionRetry"] : [])];
  const result = [...opening.filter(key => !openingRows.has(key)), ...OPENING_ROW_IDS.filter(key => !opening.includes(key)),
    ...delivery.filter(key => !expectedDelivery.includes(key)), ...expectedDelivery.filter(key => !delivery.includes(key))];
  const exactSet = (actual, expected) => Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length &&
    expected.every(value => actual.includes(value));
  for (const row of context.rows) {
    if (!["current", "historical"].includes(row.mapping.status)) continue;
    const selectors = row.mapping.selectors ?? [];
    const valid = selectors.some(selector => Array.isArray(selector.event) && selector.event.length &&
      Array.isArray(selector.owner) && selector.owner.length);
    // Compare each active producer registry row to the report's actual
    // owned selectors, not just to the census of row names.
    const covered = row.producerIssue === 597 ? selectors.some(selector => selector.row === row.key &&
      selector.event.includes("opening-op") && exactSet(selector.owner, openingOwners(row.key))) :
      row.producerIssue === 600 ? selectors.some(selector => selector.row === row.key &&
        selector.event.includes("delivery-edge") && exactSet(selector.kind, deliveryKindsFor(row.key, contractVersion)) &&
        exactSet(selector.owner, deliveryOwners(row.key))) :
      row.producerIssue === 596 ? (actionSelectors.get(row.key) ?? []).every(expected => selectors.some(actual =>
        exactSet(actual.event, expected.event) && exactSet(actual.owner, expected.owner) &&
        ["kind", "phase", "outcome", "relation", "same", "identity"].every(field => expected[field] === undefined || exactSet(actual[field], expected[field])) &&
        actual.requires === expected.requires)) :
      row.producerIssue === 598 ? selectors.some(selector => selector.process === row.key && selector.event.includes("job") &&
        exactSet(selector.owner, workOwners(row.key))) :
      row.producerIssue === 601 && (observationSelectors.get(row.key) ?? []).every(expected => selectors.some(actual => actual === expected));
    if (!valid || !covered) result.push(row.key);
  }
  return [...new Set(result)].sort();
}
