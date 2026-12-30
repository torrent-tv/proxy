# Proposal: a closed piece is read in turns with the rest of the thread

Issue: torrent-tv/meta#588. It stands on `copied-picture-evidence`.

## Why

When the encoder has closed a piece, the proxy reads its samples, judges whether the piece is whole, proves a copied picture
against its input where that is needed, and gives the piece its served name. All of it was done in one stretch, over lists with
an object for each sample, and a proved piece had its samples read three times. The time the main thread was held and the heap
followed the number of pictures (`design.md`, "Measurements").

## What changes

The samples are walked over the bytes of the closed file, and no object is kept for any. Every walk stops after each 4096
samples or boxes, where the thread is handed back by the turns of `utils/take-turns.js`. A piece below that is read, judged
and published in the turn its name arrives, as before.

A run answers what its encoder says in the order it came: a name, our stop or the end of the process that arrives while a piece is
read waits for that piece. The verdict on the neighbouring pieces and the publication are one turn.

The samples of a proved piece are read once. The store checks by the digest that the bytes it stores are those the record was
made of, and takes the ranges read of them.

Which pieces are published, their bytes and the record stored with them stay as they are.
