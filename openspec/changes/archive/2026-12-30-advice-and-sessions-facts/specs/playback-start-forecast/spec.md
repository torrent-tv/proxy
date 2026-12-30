## REMOVED Requirements

### Requirement: The proxy tells the page the quality advice when it changes

**Reason**: The advice and the live sessions are facts of the store `viewing.sync`, which every connection of the viewer reads (`viewer-intents`, "The quality advice is a fact of the proxy's store", "The live
sessions of a viewer are a fact of the proxy's store").
**Migration**: The page reads the facts. No message of the old form is sent.
