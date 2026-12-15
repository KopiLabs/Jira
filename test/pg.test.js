process.env.TEST_DB = "pg";
await import("./core.test.js?postgres");
