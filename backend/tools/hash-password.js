// Make a salted password hash for dbo.tbUser.PasswordHash (MCAInfoDB).
//   node backend/tools/hash-password.js            -> asks for the password (not shown, not saved in shell history)
// Prints:  scrypt$<N>$<salt hex>$<hash hex>
// verifyPassword() is what the server uses to check a login against a stored hash.
const crypto = require("crypto");

const N = 16384; // scrypt cost
const KEYLEN = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, KEYLEN, { N });
  return `scrypt$${N}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

function verifyPassword(password, stored) {
  const [scheme, n, saltHex, hashHex] = String(stored).split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, "hex"), expected.length, { N: Number(n) });
  return crypto.timingSafeEqual(actual, expected);
}

module.exports = { hashPassword, verifyPassword };

if (require.main === module) {
  // Read the password from stdin so it never appears on the command line.
  let input = "";
  process.stdin.setEncoding("utf8");
  if (process.stdin.isTTY) process.stdout.write("Password: ");
  process.stdin.on("data", (d) => (input += d));
  process.stdin.on("end", () => {
    const password = input.replace(/\r?\n$/, "");
    if (!password) {
      console.error("No password given.");
      process.exit(1);
    }
    console.log(hashPassword(password));
  });
}
