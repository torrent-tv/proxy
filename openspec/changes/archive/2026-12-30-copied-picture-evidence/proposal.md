# Proposal: the evidence of a copied picture is taken as it is written

Issue: torrent-tv/meta#588. It stands on `encoder-input` (the change "the encoder's input is read packet by packet").

## Why

A copied piece that has a picture shown outside its cuts is published only when its samples are proved to be those of its input
(torrent-tv/meta#604). The proof needs evidence of the input, which is let go of once written. The evidence was taken before
the writing, in one stretch over all bytes of the input, as an object with a hash for each picture: the time the main thread was
held and the heap both followed what the file states (`design.md`, "Measurements").

## What changes

The evidence is taken from the bytes on their way to the encoder. It is one running digest over the pictures in order, and for
each picture a record of 17 bytes with its time, its duration and three marks. The records are counted in the input's reservation
and stay counted until the piece is published or its run ends. No second pass over the bytes is made, and none is kept.

Which pieces need a proof, which are proved and what record is stored with them stay as they are.

## Out of scope

The stored record and its checks, and the judgement of pieces that need no proof.
