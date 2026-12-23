# Validate probe echo measurements (torrent-tv/meta#305)

## Why

In `services/transport/delivery-probe.js`, `noteEcho` converts measurements
with `Number(...)` before checking their range. That accepts a numeric string
and converts `null` to zero, so invalid input can replace a valid reading.

## What changes

Check the three values directly in `noteEcho`. Keep the existing rules for
missing measurements and keep accepting valid zero values. Other fields and
the probe verdict logic stay outside this change.
