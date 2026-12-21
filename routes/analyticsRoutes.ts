import express from "express";
import { protect } from "../middlewares/authMiddlewware.js";
import { getAnalytics } from "../controllers/analyticsController.js";

const analyticsRouter = express.Router();
analyticsRouter.get("/", protect, getAnalytics);

export default analyticsRouter;
