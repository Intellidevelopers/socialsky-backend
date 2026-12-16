import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { postService } from './posts.service';
import logger from '../../shared/logger';
import { textTemplateService } from './templates/text-template.service';

export class PostController {
  getTextTemplates = async (_req: Request, res: Response) => {
    res.status(200).json({ status: 'success', message: 'Text templates retrieved', data: { templates: textTemplateService.getTemplates() } });
  };
  // ── Feed ───────────────────────────────────────────────────────────────────

  getFeed = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await postService.getFeed(new Types.ObjectId(userId), req.query as any);
      res.status(200).json({
        status: 'success',
        message: 'Feed retrieved',
        data: result
      });
    } catch (err) {
      logger.error('Error in getFeed:', err);
      next(err);
    }
  };

  getMyPosts = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await postService.getUserPosts(new Types.ObjectId(userId), req.query as any);
      res.status(200).json({
        status: 'success',
        message: 'My posts retrieved',
        data: result
      });
    } catch (err) {
      logger.error('Error in getMyPosts:', err);
      next(err);
    }
  };

  getBookmarkedPosts = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await postService.getBookmarkedPosts(new Types.ObjectId(userId), req.query as any);
      res.status(200).json({
        status: 'success',
        message: 'Bookmarked posts retrieved',
        data: result
      });
    } catch (err) {
      logger.error('Error in getBookmarkedPosts:', err);
      next(err);
    }
  };

  getLikedPosts = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await postService.getLikedPosts(new Types.ObjectId(userId), req.query as any);
      res.status(200).json({
        status: 'success',
        message: 'Liked posts retrieved',
        data: result
      });
    } catch (err) {
      logger.error('Error in getLikedPosts:', err);
      next(err);
    }
  };

  getFollowingFeed = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await postService.getFollowingFeed(new Types.ObjectId(userId), req.query as any);
      res.status(200).json({
        status: 'success',
        message: 'Following feed retrieved',
        data: result
      });
    } catch (err) {
      logger.error('Error in getFollowingFeed:', err);
      next(err);
    }
  };

  getFriendsFeed = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await postService.getFriendsFeed(new Types.ObjectId(userId), req.query as any);
      res.status(200).json({
        status: 'success',
        message: 'Friends feed retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getFriendsFeed:', err);
      next(err);
    }
  };

  getGlobalFeed = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await postService.getGlobalFeed(
        new Types.ObjectId(userId),
        req.params.type as 'trending' | 'recommended' | 'new',
        req.query as any
      );
      res.status(200).json({
        status: 'success',
        message: 'Global feed retrieved',
        data: result
      });
    } catch (err) {
      logger.error('Error in getGlobalFeed:', err);
      next(err);
    }
  };

  // ── Single post ────────────────────────────────────────────────────────────

  getPost = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const { commentLimit, before } = req.query;
      const data = await postService.getPost(
        req.params.id as string,
        new Types.ObjectId(userId),
        commentLimit === undefined ? undefined : { limit: Number(commentLimit), before: before ? Number(before) : undefined }
      );
      res.status(200).json({
        status: 'success',
        message: 'Post retrieved',
        data
      });
    } catch (err) {
      logger.error('Error in getPost:', err);
      next(err);
    }
  };

  incrementViews = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const viewsCount = await postService.incrementViews(
        req.params.id as string,
        new Types.ObjectId(userId),
        req.body
      );
      res.status(200).json({
        status: 'success',
        message: 'Views incremented',
        data: { viewsCount }
      });
    } catch (err) {
      logger.error('Error in incrementViews:', err);
      next(err);
    }
  };

  checkCommentsAllowed = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { post } = await postService.getPost(
        req.params.id as string,
        new Types.ObjectId((req as any).user.id)
      );
      res.status(200).json({
        status: 'success',
        data: { isCommentAllowed: post.isCommentAllowed }
      });
    } catch (err) {
      logger.error('Error in checkCommentsAllowed:', err);
      next(err);
    }
  };

  // ── Create post ────────────────────────────────────────────────────────────

  createPost = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const files = req.files as Express.Multer.File[];
      const post = await postService.createPost(new Types.ObjectId(userId), req.body, files, req.header('Idempotency-Key'));
      res.status(201).json({
        status: 'success',
        message: 'Post created',
        data: { post }
      });
    } catch (err) {
      next(err);
    }
  };

  createSignedUpload = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const upload = await postService.createSignedUpload(new Types.ObjectId(userId), req.body);
      res.status(201).json({
        status: 'success',
        message: 'Signed upload URL created',
        data: {
          upload,
          cacheControl: 'public,max-age=31536000,immutable'
        }
      });
    } catch (err) {
      next(err);
    }
  };

  completeSignedUpload = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const post = await postService.completeSignedUpload(new Types.ObjectId(userId), req.body, req.header('Idempotency-Key'));
      res.status(201).json({
        status: 'success',
        message: 'Signed upload completed',
        data: { post }
      });
    } catch (err) {
      next(err);
    }
  };

  repost = async (req: Request, res: Response, next: NextFunction) => {
    try { const data = await postService.setRepost(req.params.id as string, new Types.ObjectId((req as any).user.id), req.method === 'POST'); res.status(200).json({ status: 'success', message: 'Repost updated', data }); }
    catch (err) { next(err); }
  };

  // ── Update post ────────────────────────────────────────────────────────────

  updatePost = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const post = await postService.updatePost(req.params.id as string, new Types.ObjectId(userId), req.body);
      res.status(200).json({
        status: 'success',
        message: 'Post updated',
        data: { post }
      });
    } catch (err) {
      logger.error('Error in updatePost:', err);
      next(err);
    }
  };

  // ── Delete post ────────────────────────────────────────────────────────────

  deletePost = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      await postService.deletePost(req.params.id as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Post deleted'
      });
    } catch (err) {
      logger.error('Error in deletePost:', err);
      next(err);
    }
  };

  // ── Like / Unlike post ─────────────────────────────────────────────────────

  likePost = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const data = await postService.likePost(req.params.id as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Post liked',
        data
      });
    } catch (err) {
      logger.error('Error in likePost:', err);
      next(err);
    }
  };

  unlikePost = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const data = await postService.unlikePost(req.params.id as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Post unliked',
        data
      });
    } catch (err) {
      logger.error('Error in unlikePost:', err);
      next(err);
    }
  };

  // ── Bookmark / Unbookmark ──────────────────────────────────────────────────

  bookmarkPost = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const data = await postService.bookmarkPost(req.params.id as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Post bookmarked',
        data
      });
    } catch (err) {
      logger.error('Error in bookmarkPost:', err);
      next(err);
    }
  };

  unbookmarkPost = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await postService.unbookmarkPost(req.params.id as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Post unbookmarked',
        data: result
      });
    } catch (err) {
      logger.error('Error in unbookmarkPost:', err);
      next(err);
    }
  };

  // ── Not Interested ──────────────────────────────────────────────────────────

  notInterested = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await postService.notInterested(req.params.id as string, new Types.ObjectId(userId));
      res.status(200).json({
        status: 'success',
        message: 'Marked as not interested',
        data: result
      });
    } catch (err) {
      logger.error('Error in notInterested:', err);
      next(err);
    }
  };

  reportPost = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const report = await postService.reportPost(
        req.params.id as string,
        new Types.ObjectId(userId),
        req.body
      );
      res.status(201).json({
        status: 'success',
        message: 'Report submitted successfully',
        data: report
      });
    } catch (err) {
      logger.error('Error in reportPost:', err);
      next(err);
    }
  };

  // ── Comments ───────────────────────────────────────────────────────────────

  addComment = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const comment = await postService.addComment(req.params.id as string, new Types.ObjectId(userId), req.body.text);
      res.status(201).json({
        status: 'success',
        message: 'Comment added',
        data: { comment }
      });
    } catch (err) {
      logger.error('Error in addComment:', err);
      next(err);
    }
  };

  addReply = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const { text, mentionedUserId, replyId } = req.body;
      const reply = await postService.addReply(
        req.params.id as string,
        req.params.cId as string,
        new Types.ObjectId(userId),
        text,
        mentionedUserId,
        replyId
      );
      res.status(201).json({
        status: 'success',
        message: 'Reply added',
        data: { reply }
      });
    } catch (err) {
      logger.error('Error in addReply:', err);
      next(err);
    }
  };

  deleteComment = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const { rId } = req.query as { rId?: string };

      if (rId) {
        await postService.deleteReply(
          req.params.id as string,
          req.params.cId as string,
          rId,
          new Types.ObjectId(userId)
        );
        return res.status(200).json({
          status: 'success',
          message: 'Reply deleted'
        });
      }

      await postService.deleteComment(
        req.params.id as string,
        req.params.cId as string,
        new Types.ObjectId(userId)
      );
      res.status(200).json({
        status: 'success',
        message: 'Comment deleted'
      });
    } catch (err) {
      logger.error('Error in deleteComment:', err);
      next(err);
    }
  };

  // ── Like / Unlike comment ──────────────────────────────────────────────────

  likeComment = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const data = await postService.likeComment(
        req.params.id as string,
        req.params.cId as string,
        new Types.ObjectId(userId)
      );
      res.status(200).json({
        status: 'success',
        message: 'Comment liked',
        data
      });
    } catch (err) {
      logger.error('Error in likeComment:', err);
      next(err);
    }
  };

  unlikeComment = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const data = await postService.unlikeComment(
        req.params.id as string,
        req.params.cId as string,
        new Types.ObjectId(userId)
      );
      res.status(200).json({
        status: 'success',
        message: 'Comment unliked',
        data
      });
    } catch (err) {
      logger.error('Error in unlikeComment:', err);
      next(err);
    }
  };

  // ── Like / Unlike reply ────────────────────────────────────────────────────

  likeReply = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const data = await postService.likeReply(
        req.params.id as string,
        req.params.cId as string,
        req.params.rId as string,
        new Types.ObjectId(userId)
      );
      res.status(200).json({
        status: 'success',
        message: 'Reply liked',
        data
      });
    } catch (err) {
      logger.error('Error in likeReply:', err);
      next(err);
    }
  };

  unlikeReply = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const data = await postService.unlikeReply(
        req.params.id as string,
        req.params.cId as string,
        req.params.rId as string,
        new Types.ObjectId(userId)
      );
      res.status(200).json({
        status: 'success',
        message: 'Reply unliked',
        data
      });
    } catch (err) {
      logger.error('Error in unlikeReply:', err);
      next(err);
    }
  };
}

export const postController = new PostController();
