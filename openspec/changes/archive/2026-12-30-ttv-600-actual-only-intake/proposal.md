# Preserve proxy delivery evidence after the legacy wait

After the first frame following a seek, the browser ends its legacy wait
but continues to send actual delivery context. The proxy serves those
fragments but omits its own delivery observations because the HTTP hook
requires legacy wait headers.

Admit the validated actual request independently in
[Torrent TV #600](https://github.com/torrent-tv/meta/issues/600). Keep
the existing ownership checks and the ordinary response.
