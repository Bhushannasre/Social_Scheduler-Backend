import express from "express";
import {protect} from "../middlewares/authMiddlewware.js";
import {generatePost, getGenerations, getPosts, schedulePosts, deletePost, deleteGeneration, updatePost} from "../controllers/postController.js";
import { upload } from "../config/multer.js";
const postRouter = express.Router();
postRouter.get('/', protect, getPosts);
postRouter.get('/generations', protect, getGenerations);
postRouter.delete('/generations/:id', protect, deleteGeneration);
postRouter.post('/', protect,upload.single("media"), schedulePosts);
postRouter.post('/generate', protect, generatePost);

postRouter.patch('/:id', protect, updatePost);
postRouter.delete('/:id', protect, deletePost);

export default postRouter;