import "dotenv/config";
import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import mongoose from "mongoose";
import connectDB from "./config/db.js";
import authRouter from "./routes/authRoutes.js";
import socialAuthRouter from "./routes/socialAuthRoutes.js";
import accountRouter from "./routes/accountRoutes.js";
import postRouter from "./routes/postRoutes.js";
import activityRouter from "./routes/activityLogRoutes.js";
import analyticsRouter from "./routes/analyticsRoutes.js";
import { initScheduler } from "./services/schedulerService.js";

const app = express();
// Database connection
await connectDB();
const PORT = Number(process.env.PORT) || 8000;

// CLIENT_URL can list several origins, comma-separated (e.g. Vercel production + preview)
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5174")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Requests without an Origin (curl, health checks, server-to-server) are allowed
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      callback(null, false);
    },
    credentials: true,
  })
);
app.use(express.json());

app.get("/", (req: Request, res: Response) => {
  res.send("Server is running");
});

// Health check for Render and for an uptime pinger (keeps a free instance awake so the scheduler runs)
app.get("/api/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", db: mongoose.connection.readyState === 1 ? "connected" : "disconnected", uptime: Math.round(process.uptime()) });
});

app.use("/api/auth", authRouter);
app.use("/api/social-auth", socialAuthRouter);
app.use("/api/accounts", accountRouter);
app.use("/api/posts", postRouter);
app.use("/api/activity", activityRouter);
app.use("/api/analytics", analyticsRouter);

// Initialize scheduler
initScheduler();

// 404 for unknown routes
app.use((_req: Request, res: Response) => {
  res.status(404).json({ message: "Route not found" });
});

// Global error handler
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).send(err?.response?.data?.message || err?.message || "Internal Server Error");
});


app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});