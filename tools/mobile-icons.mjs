// Package Control's approved artwork for the OS masks. The desktop iOS export
// already has an opaque white matte, so composite the original instead.
import { readFile, writeFile, unlink, lstat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { repositoryRoot } from "./artifact-paths.mjs";

const source = join(repositoryRoot, "assets/branding/ToskLight Control.png");
const background = "#00051d";
for (const [asset, size] of [
  ["iphone-remote/Assets.xcassets/AppIcon.appiconset/AppIcon.png", 1024],
  ["iphone-remote/Assets.xcassets/RemoteMark.imageset/RemoteMark.png", 120],
  ["android-remote/src/main/res/drawable-nodpi/remote_mark.png", 432],
]) {
  const path = join(repositoryRoot, "apps", asset);
  const bytes = await sharp(source).flatten({ background }).resize(size).png().toBuffer();
  if (process.argv.includes("--check")) {
    const input = sharp(await readFile(path));
    const { width, height, hasAlpha } = await input.metadata();
    const pixels = await input.raw().toBuffer();
    if (width !== size || height !== size || hasAlpha ||
        ![0, size - 1, size * (size - 1), size * size - 1].every(i =>
          pixels.subarray(3 * i, 3 * i + 3).toString("hex") === background.slice(1))) {
      throw new Error(`Invalid or padded mobile icon: ${asset}`);
    }
  } else {
    if ((await lstat(path).catch(() => null))?.isSymbolicLink()) await unlink(path);
    await writeFile(path, bytes);
  }
}
