import express from "express";
import "dotenv/config";
import cors from "cors";
import cookieParser from "cookie-parser";
import { connectToDatabase } from "./config/db.js";

import authRouter from "./routes/authRoutes.js";
import projectRouter from "./routes/projectRoutes.js";

const app = express();
app.set("trust proxy", 1);

const allowedOrigins = (process.env.ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

app.use(cors({
    origin: allowedOrigins,
    credentials: true
}));

app.use(cookieParser());
app.use(express.json());

app.get("/", (req, res) => {
    res.send("Server is Live!");
});

// Connect to MongoDB before handling /api routes
app.use("/api", async (_req, _res, next) => {
    try {
        await connectToDatabase();
        next();
    } catch (error) {
        next(error);
    }
});

app.use("/api/auth", authRouter);
app.use("/api/projects", projectRouter);

// Centralized error handler
app.use((err, _req, res, _next) => {
    console.error(`[Error] ${err.message}`);
    res.status(500).json({ error: err.message });
});

// Run locally, but let Vercel handle requests in production
if (!process.env.VERCEL) {
    const port = process.env.PORT || 3000;

    app.listen(port, () => {
        console.log(`Server is running at http://localhost:${port}`);
    });
}

export default app;