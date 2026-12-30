# Observe an ordinary native buffer's same-scope soundtrack selection rebind

A valid current soundtrack group change can bind the same live physical
SourceBuffer under a different logical selection. Strict revision-spanning
lifetime validation must not reject that actual same-scope attachment. Keep
the exact previous physical lifetime proof, without attributing previous
selection work to the new one. See Torrent TV #600.
