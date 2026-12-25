/**
 * @file What a torrent's own names say about a track shipped as its own file.
 *
 * The rule worth pinning is the releaser one, because getting it wrong invents
 * an author. In the field case — `[HorribleSubs] Drifters - 02 [1080p].mka` in
 * `Rus Sound/`, beside `[HorribleSubs] Drifters - 02 [1080p].mkv` — the dub
 * carries the picture's own brackets and nothing else, so there is nothing
 * truthful to say about who made it. The subtitles of the same release sit in
 * `Sub/[Stan WarHammer & Nesitach]/`, a bracket the picture does not carry, and
 * that one IS their author.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  languageFromFolderNames,
  releaserFrom,
  sidecarNaming
} from "../../services/torrent/naming.js";
import { assertLinear, forGeneratedTexts } from "./helpers/linear-text.js";
/**
 * Read a whole path, the way the pairing does. `code` is `"und"` where nothing
 * was read, and `group` is what the browser calls the releaser.
 *
 * @param {string} relativePath
 * @param {string} [videoName]
 * @returns {{ code: string, group: string | null }}
 */
function readPath(relativePath, videoName = "") {
  const parts = String(relativePath).split("/");
  const naming = sidecarNaming({
    folders: parts.slice(0, -1),
    fileName: parts[parts.length - 1],
    videoName
  });
  return { ...naming, code: naming.code ?? "und", group: naming.releaser };
}


const VIDEO_NAME = "[HorribleSubs] Drifters - 02 [1080p].mkv";

test("a folder naming a language is read, whole segment or word", () => {
  assert.equal(languageFromFolderNames(["ENG"])?.code, "en");
  assert.equal(languageFromFolderNames(["Rus Sound"])?.code, "ru");
  assert.equal(languageFromFolderNames(["Sub", "Russian"])?.code, "ru");
  assert.equal(languageFromFolderNames([])?.code, undefined);
});

test("the innermost folder answers first", () => {
  assert.equal(languageFromFolderNames(["Russian", "English Dub"])?.code, "en");
});

test("a two-letter word inside a longer folder name is not taken for a language", () => {
  // "No" is Norwegian as a whole segment, but a word in `No Subs` is a word.
  assert.equal(languageFromFolderNames(["No Subs"]), null);
  assert.equal(languageFromFolderNames(["no"])?.code, "no");
});

test("a bracket the picture also carries is not the sidecar's author", () => {
  assert.equal(
    releaserFrom({
      folders: ["Rus Sound"],
      fileName: "[HorribleSubs] Drifters - 02 [1080p].mka",
      videoName: VIDEO_NAME
    }),
    null
  );
});

test("a bracket only the sidecar carries is its author", () => {
  assert.equal(
    releaserFrom({
      folders: ["Sub", "[Stan WarHammer & Nesitach]"],
      fileName: "[HorribleSubs] Drifters - 02 [1080p].ass",
      videoName: VIDEO_NAME
    }),
    "Stan WarHammer & Nesitach"
  );
});

test("a bracket describing the encode is never an author", () => {
  for (const token of ["1080p", "x264", "HEVC", "WEB-DL", "AAC", "5.1", "10bit", "78EFD746", "RUS"]) {
    assert.equal(
      releaserFrom({ folders: [], fileName: `Film [${token}].mka`, videoName: "Other.mkv" }),
      null,
      `[${token}] should not be read as a releaser`
    );
  }
});

test("the innermost folder is preferred to the file name", () => {
  assert.equal(
    releaserFrom({ folders: ["[TeamA]"], fileName: "[TeamB] ep.ass", videoName: "ep.mkv" }),
    "TeamA"
  );
});

test("language and author together, for the field case", () => {
  assert.deepEqual(
    sidecarNaming({
      folders: ["Rus Sound"],
      fileName: "[HorribleSubs] Drifters - 02 [1080p].mka",
      videoName: VIDEO_NAME
    }),
    { code: "ru", name: "Russian", releaser: null, team: null, title: null, isForced: false, isHearingImpaired: false, isDefault: false }
  );
  assert.deepEqual(
    sidecarNaming({
      folders: ["Sub", "[Stan WarHammer & Nesitach]"],
      fileName: "[HorribleSubs] Drifters - 02 [1080p].ass",
      videoName: VIDEO_NAME
    }),
    {
      code: null,
      name: null,
      releaser: "Stan WarHammer & Nesitach",
      team: "Stan WarHammer & Nesitach",
      title: null,
      isForced: false,
      isHearingImpaired: false,
      isDefault: false
    }
  );
});

test("track titles are separate from teams, and legacy releaser identity is preserved", () => {
  for (const title of ["Signs", "Full", "Commentary"]) {
    const naming = sidecarNaming({ folders: [], fileName: `Film.${title}.rus.ass`, videoName: "Film.mkv" });
    assert.equal(naming.title, title);
    assert.equal(naming.team, null);
    assert.equal(naming.releaser, title);
  }
  const naming = sidecarNaming({ folders: ["Subs", "[Anilibria]"], fileName: "Film.rus.ass", videoName: "Film.mkv" });
  assert.equal(naming.team, "Anilibria");
  assert.equal(naming.title, null);
  assert.equal(naming.releaser, "Anilibria");
});

test("a track with a title and a team answers the title as its releaser and keeps the team", () => {
  const naming = sidecarNaming({ folders: ["[Anilibria]"], fileName: "Film.Full.rus.ass", videoName: "Film.mkv" });
  assert.equal(naming.releaser, "Full");
  assert.equal(naming.team, "Anilibria");
});

test("a group is no team only when the whole of it is a generic track title, in any case", () => {
  const teamOf = (group) => sidecarNaming({ folders: [`[${group}]`], fileName: "x.ass" }).team;
  for (const title of ["FULL", "sign", "Signs", "commentary"]) assert.equal(teamOf(title), null, title);
  for (const team of ["Skyfull", "Signum"]) assert.equal(teamOf(team), team);
});

test("a subtitle file takes its author from the folder the release put it in", () => {
  const info = readPath("Sub/[Stan WarHammer & Nesitach]/[HorribleSubs] Drifters - 02 [1080p].ass", VIDEO_NAME);
  assert.equal(info.group, "Stan WarHammer & Nesitach");
});

test("the picture's own release group is never reported as the translator", () => {
  const info = readPath("Sub/[HorribleSubs] Drifters - 02 [1080p].ass", VIDEO_NAME);
  assert.equal(info.group, null);
});

test("the language of a subtitle folder is read where the whole segment is not a language", () => {
  const info = readPath("Rus Sub/ep.srt", "ep.mkv");
  assert.equal(info.code, "ru");
});

test("what the rules answer with nothing to go on", () => {
  const info = readPath("ep.srt");
  assert.equal(info.code, "und");
  assert.equal(info.group, null);
});

/** What the releaser's bracketed groups were before they were read by a scan. */
function bracketTokensByExpression(text) {
  return [...text.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1].trim()).filter((token) => token.length > 0);
}

/** Whether a group of this one token names a releaser, which a description of the encode does not. */
const namesReleaser = (token) => releaserFrom({ folders: [], fileName: `[${token}].mka` }) !== null;

test("the releaser is read from groups that run from `[` to the next `]`", () => {
  const from = (name) => releaserFrom({ folders: [], fileName: `${name}.mka` });
  assert.equal(from("Film [[Team]"), "[Team");
  assert.equal(from("Film [] [Team]"), "Team");
  assert.equal(from("Film []Team]"), null);
  assert.equal(from("Film [Team"), null);
});

test("the releaser comes from the groups the expression before the scan found", () => {
  forGeneratedTexts(5820, ["[", "]", "[]", "a", "Team", "я", " ", "\t", "\n", "\r", "\u2028"], (text) => {
    const tokens = bracketTokensByExpression(text);
    assert.equal(releaserFrom({ folders: [], fileName: `${text}.mka` }), tokens.find(namesReleaser) ?? null, JSON.stringify(text));
    // The same reading of the picture's name: a group it carries is not an author.
    const own = releaserFrom({ folders: ["[Own]", text], fileName: "x.mka", videoName: `${text}.mkv` });
    assert.equal(own, "Own", JSON.stringify(text));
  });
});

test("a sidecar name of many `[` is read for its releaser in linear time", () => {
  assertLinear(2000, (size) => {
    const fileName = `${"[".repeat(size)}.mka`;
    return () => releaserFrom({ folders: [], fileName });
  });
});
