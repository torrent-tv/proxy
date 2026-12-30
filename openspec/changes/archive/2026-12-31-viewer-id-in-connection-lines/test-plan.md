# Test plan: the lines about a viewer's connection hold a bounded id (proxy)

`test/no-torrent/viewer-id-in-connection-lines.test.js`, unit: the handler over channels that are plain objects, no network. One viewer comes on two connections, which close one after the other, so that each of the three lines is written.

Cases: a UUID; 64 and 65 characters; the longest id a message holds; a line break; a line break before 64 letters, which shows that the cut is made before the escape. In each the id told to the callbacks is whole.

The tests of 65 characters, of the longest id and of the cut before the escape check the fault found by #574: before this change the line held the whole id. The other three passed before the change and hold what must stay.
