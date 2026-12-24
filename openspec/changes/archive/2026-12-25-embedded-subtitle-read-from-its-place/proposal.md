# An embedded subtitle is read from the viewer's place (torrent-tv/meta#261, AC8)

## Why

On Home Assistant on 2026-12-24 a seek to 900 s with an embedded subtitle chosen took 185 s; the picture was there after 40 s. The rest
was the subtitle's packet read, which went through the file from 40.8 MB on, where the read before the seek had stopped.

## What

The packet read of an embedded subtitle starts at the clusters that hold the lines of the asked stretch, and ends there, where the
file's own index states them.

## Not changed

A file whose index does not state the lines is read as today. So are picture and sound.
