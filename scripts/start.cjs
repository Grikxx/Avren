process.env.NODE_ENV = "production";
const { app } = require("../apps/api/dist/index.js");
const { initialize } = require("../apps/api/dist/db.js");
initialize().then(() => {
  const port = Number(process.env.PORT || 5002);
  app.listen(port, process.env.HOST || "0.0.0.0", () =>
    console.log("Avren listening on port", port),
  );
});
