import { Response } from "express";
import mongoose from "mongoose";
import { AuthRequest } from "../middlewares/authMiddlewware.js";
import { Account } from "../models/Account.js";
import zernio from "../services/zernioService.js";

// GET /api/accounts
export const getAccounts = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const accounts = await Account.find({ user: req.user._id }).select("-accessToken");
    res.json(accounts);
  } catch (error: any) {
    res.status(500).json({ error: error?.message || "Server error" });
  }
};

// POST /api/accounts
export const addAccount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { platform, handle, zernioAccountId } = req.body;

    if (!platform || !zernioAccountId) {
      res.status(400).json({ error: "platform and zernioAccountId are required" });
      return;
    }

    const account = await Account.create({
      user: req.user._id,
      platform,
      handle: handle || "unknown",
      zernioAccountId,
      status: "connected",
    });
    res.status(201).json(account);
  } catch (error: any) {
    res.status(500).json({ error: error?.message || "Server error" });
  }
};

// DELETE /api/accounts/:id
export const disconnectAccount = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      res.status(400).json({ error: "Invalid account id" });
      return;
    }

    const account = await Account.findOne({ _id: id, user: req.user._id });
    if (!account) {
      res.status(404).json({ error: "Account not found" });
      return;
    }

    // Disconnect on Zernio first, so a failure doesn't leave an orphaned account there
    if (account.zernioAccountId) {
      try {
        await zernio.accounts.deleteAccount({ path: { accountId: account.zernioAccountId } });
      } catch (error: any) {
        // If Zernio no longer has it, carry on and remove it locally
        if (error?.statusCode !== 404) {
          res.status(502).json({ error: error?.message || "Failed to disconnect from Zernio" });
          return;
        }
      }
    }

    await account.deleteOne();
    res.json({ message: "Account disconnected successfully" });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || "Server error" });
  }
};
