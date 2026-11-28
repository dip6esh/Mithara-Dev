// Safety net for the release build: the app's updater needs a small file called latest.yml next to the
// installer (it says which version is newest and how to verify the download). electron-builder normally
// writes it; if it didn't, this creates the same file from the finished installer.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const pkg = require("../package.json");
const dist = path.join(__dirname, "..", "dist");
const out = path.join(dist, "latest.yml");

if (fs.existsSync(out)) {
  console.log("latest.yml already exists - nothing to do.");
  process.exit(0);
}

const name = `Mithara-Admin-Setup-${pkg.version}.exe`;
const file = path.join(dist, name);
if (!fs.existsSync(file)) {
  console.error(`Installer not found: ${file}`);
  process.exit(1);
}

const sha512 = crypto.createHash("sha512").update(fs.readFileSync(file)).digest("base64");
const size = fs.statSync(file).size;

const yml = [
  `version: ${pkg.version}`,
  "files:",
  `  - url: ${name}`,
  `    sha512: ${sha512}`,
  `    size: ${size}`,
  `path: ${name}`,
  `sha512: ${sha512}`,
  `releaseDate: '${new Date().toISOString()}'`,
  "",
].join("\n");

fs.writeFileSync(out, yml);
console.log(`Created ${out}`);
