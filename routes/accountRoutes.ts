import express from "express";
import { protect } from "../middlewares/authMiddlewware.js";
import { getAccounts, disconnectAccount } from "../controllers/accountController.js";

const accountRouter = express.Router();

accountRouter.get("/", protect, getAccounts);
accountRouter.delete("/:id", protect, disconnectAccount);

export default accountRouter;
