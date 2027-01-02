# Proposal: A version npm holds back does not stop the later ones

Issue: torrent-tv/meta#503.

## Why

`changeset publish` of `@torrent-tv/proxy@2.125.3` succeeded and `v2.125.3` was pushed, but npm did not serve the
version. The next release run started at that tag's commit, saw no version with `npm view`, published it again and
failed with `E409 Cannot publish over previously staged version "2.125.3"`
(https://github.com/torrent-tv/proxy/actions/runs/53323343180). The later versions were never tried.

## What changes

1. `.github/workflows/main.yml`, job `publish`: a version whose tag is on origin is not published again. The tag is
   pushed only after npm accepted the package. Its tag and GitHub Release steps run as before.
2. The spec `contract-release` states it.
