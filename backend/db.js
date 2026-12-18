// SQL Server connection (mssql + msnodesqlv8 = Windows authentication, no password stored).
// The server logs in as the Windows account that runs `npm run dev` / `npm run prod`.
// Settings: DB_SERVER and DB_NAME in backend/.env.dev or backend/.env.prod.
const sql = require("mssql/msnodesqlv8");

const DB_SERVER = process.env.DB_SERVER || "localhost";
const DB_NAME = process.env.DB_NAME || "MCAInfoDB";
const DB_DRIVER = process.env.DB_DRIVER || "ODBC Driver 18 for SQL Server";

let poolPromise = null;

// Connects on first use; after a failure the next call tries again.
function getPool() {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool({
      connectionString:
        `Driver={${DB_DRIVER}};Server=${DB_SERVER};Database=${DB_NAME};` +
        "Trusted_Connection=yes;TrustServerCertificate=yes;",
    })
      .connect()
      .catch((err) => {
        poolPromise = null;
        throw err;
      });
  }
  return poolPromise;
}

module.exports = { sql, getPool, DB_SERVER, DB_NAME };
