// One-time setup for publishing from the admin panel.
//
//   node tools/setup-admin-key.js
//
// Asks for the admin password and a GitHub fine-grained token
// (repo ANUUU-23/Portfolio, Contents: Read and write), encrypts the token
// with the password and writes admin-key.json. Commit and push that file.
// Run it again whenever the token expires.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const readline = require("readline");

const root = path.join(__dirname, "..");
const adminJs = fs.readFileSync(path.join(root, "admin.js"), "utf8");
const check = {
  salt: adminJs.match(/salt: "([^"]+)"/)[1],
  hash: adminJs.match(/hash: "([^"]+)"/)[1],
  iterations: +adminJs.match(/iterations: (\d+)/)[1],
};

// Queue input lines so answers typed (or pasted) ahead of the prompt aren't lost.
const rl = readline.createInterface({ input: process.stdin });
const lines = [];
const waiting = [];
rl.on("line", (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
rl.on("close", () => waiting.splice(0).forEach((r) => r("")));
const ask = (q) => {
  process.stdout.write(q);
  return lines.length ? Promise.resolve(lines.shift()) : new Promise((r) => waiting.push(r));
};

(async () => {
  const password = await ask("Admin password: ");
  const hash = crypto.pbkdf2Sync(password, Buffer.from(check.salt, "base64"), check.iterations, 32, "sha256");
  if (hash.toString("base64") !== check.hash) {
    console.error("That isn't the admin panel password. Nothing was written.");
    process.exit(1);
  }
  const token = (await ask("GitHub token: ")).trim();
  rl.close();
  if (!token) { console.error("No token given. Nothing was written."); process.exit(1); }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const iterations = 600000;
  const key = crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]);

  const blob = {
    v: 1, kdf: "PBKDF2-SHA256", iterations,
    salt: salt.toString("base64"), iv: iv.toString("base64"), data: data.toString("base64"),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(root, "admin-key.json"), JSON.stringify(blob, null, 2) + "\n");
  console.log("admin-key.json written. Commit and push it to turn on publishing.");
})();
