import express from "express";
import { generateOAuthUrl, syncAccounts } from "../controllers/socialAuthController.js";
import { protect } from "../middlewares/authMiddlewware.js";

const socialAuthRouter = express.Router();
socialAuthRouter.post('/:platform/url', protect, generateOAuthUrl);
socialAuthRouter.get('/sync', protect, syncAccounts);

export default socialAuthRouter;