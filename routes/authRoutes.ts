import { Router } from 'express';
import { registerUser, loginUser } from '../controllers/authController.js';
import { protect } from '../middlewares/authMiddlewware.js';

const authRouter= Router();

authRouter.post('/register', registerUser);
authRouter.post('/login',  loginUser);

export default authRouter;