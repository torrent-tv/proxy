# Design

`MatroskaContainer.#packetStart` starts a request for subtitle tracks alone at the first cluster, because a line that began long before
the stretch may still be shown, and the Cues of the picture cannot tell. The Cues of the subtitle track can: an entry names the cluster
of a line (`CueClusterPosition`), its time and, with `CueDuration`, its end. In the file of the field run all 383 entries of the track
carry `CueDuration`.

1. `parseCuePoint` also reads `CueDuration` (0xB2) of a position.
2. A subtitle track's index STATES its lines when the Cues were read to their end with every CuePoint understood, the track has at least
   one entry, and every entry of it carries its time, a `CueDuration` above 0 and a place among the clusters (from the first cluster to
   the end of the Segment). Otherwise the request is read as today, from the first cluster until a line at or past the end of the
   stretch. So is every request of a track one of whose read blocks has no duration of its own: such a line ends with the next one,
   which a read of the stretch alone does not see. Where the entry of such a block states an end before the stretch, no cluster is read
   and nothing tells it, until an earlier stretch reads the block.
   An entry of another track that lacks its time or its place says nothing of this one. An entry that names no track may be of any, so
   no track's index is used. Cues without a stated size, and a place named by the SeekHead that holds no Cues, are Cues that could not be
   read: the file is said to have them, so the log names the reason.
   A CuePoint that holds another CuePoint, or a CueTrackPositions that holds a CuePoint or another CueTrackPositions, is not understood:
   its size was changed and covers entries that are then not read. Its other children are left alone, as FFmpeg and mkvmerge write
   `CueRelativePosition`.
3. With such an index the lines of a stretch `[from, to)` are the entries with `time < to` and `time + duration > from`. The walk starts
   at the earliest cluster among them and is covered once it has passed the last one. A stretch without a line reads no cluster and is
   an answer with no packets. Read-ahead (`readsThrough`) ends with the last of these clusters too. Where that cluster has no stated
   size, its end is known only from the header of the element after it, which is then read.
4. The place a request would start at must be the start of a Cluster. Where nothing has been read there, the element there is looked at
   before the walk starts; inside a stretch already read, the clusters that read has passed tell it, without a new read. Where it is
   not one, the index is wrong and the request is read as today. The other entries are not looked at: the walk goes from cluster to
   cluster by their own sizes, and the last entry only says where it may end.
5. Several subtitle tracks asked for together start at the earliest of their clusters; one without such an index makes the request start
   at the first cluster.

The readings of a track are kept and joined as today (`#readTrackPackets`): a stretch read before is not read again.

A line that a whole index leaves out, or places in another cluster than its own, is lost: `SubtitleWalk` does not publish the lines of a
track read by its packets, though it meets such a line once its cluster is held for the picture. This is decided: FFmpeg
(`mkv_assemble_cues`, n7.1) and mkvmerge write an entry for every subtitle line, and publishing those lines needs code that joins the
cues of the two reads without a line published twice.

Where the index is not used, `ContainerOrchestrator` says so once per track, with the reason, as it does for negative composition
offsets (`#logNegativeOffsets`): the read from the first cluster may take minutes, and the log must tell it from a slow download.

The end of a stretch matters as much as its start: today a stretch before a long silence is read up to the next line, however far.
