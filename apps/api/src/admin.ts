import { db, initialize, query, name } from "./db";

async function run() {
  const user = name.parse(process.argv[2]);
  await initialize();
  const result = await query(
    "UPDATE users SET admin=? WHERE name=?",
    process.argv[3] === "--remove" ? 0 : 1,
    user,
  );
  if (!result.rowsAffected) throw new Error("Create this account first.");
  console.log("Updated administrator status for", user);
}
run().finally(() => db.close());
