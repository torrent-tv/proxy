---
"@torrent-tv/proxy": patch
---

Bundle the contract for explicit native capture checkpoint observations without treating them as stream closure or work completion. Allow an explicitly armed local operator to request bounded, authenticated native trace capture checkpoints without altering playback. Correlate the native worker capture checkpoint with its independently forwarded log record before accepting the proxy checkpoint. Reject trace metadata on diagnostic checkpoint requests at the data-channel intake before admitting any observations or forwarding operator credentials. Prepare exact paired native checkpoint-window capture bounds and observational prefix admission for the offline first-frame trace checker, without granting request-response or clock authority from capture receipts. Require native checkpoint samples to be published in the open browser stream and within the selected action's active revision, without erasing earlier valid observations after the terminal.
