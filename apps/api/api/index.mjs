import process from "node:process";
import { parseApiEnv } from "@outpost/config";
import { createProductionApp } from "../dist/index.js";

const env = parseApiEnv(process.env);
const app = createProductionApp(env);

export default app;

