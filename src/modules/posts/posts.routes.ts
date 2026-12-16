import { param } from 'express-validator';
import { authorizeDownload } from './download';
import { creatorInsights } from './creator-insights';
import { rateLimit } from '../../shared/middleware/rate-limit.middleware';
import { publicationHistory, retryPublication } from './creator-library';
import { query } from 'express-validator';
import { startUpload, grantPart, cancelUpload } from './multipart';
import { Types } from 'mongoose';
import Post from './posts.schema';
import { postService } from './posts.service';
import { requireVisiblePost } from '../../shared/services/audience.service';
import { Router } from 'express';
import { postController } from './posts.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import {
  createPostSchema,
  updatePostSchema,
  createCommentSchema,
  createReplySchema,
  feedQuerySchema,
  signedUploadSchema,
  completeSignedUploadSchema,
  globalFeedParamSchema,
  postIdParamSchema,
  recordViewSchema,
  commentParamSchema,
  replyParamSchema,
  createReportSchema,
} from './posts.validation';
import { postUpload } from '../../shared/middleware/upload.middleware';

import { observeHomeBytes } from '../ranking/home.metrics';
import rankingRoutes from '../ranking/ranking.routes';

const router = Router();

// The shared ranking router authenticates every alias itself. Mount it
// before the posts guard to avoid a second token and session lookup.
router.use('/ranking', rankingRoutes);
router.use(authenticate);

// ── Feed & Single post ─────────────────────────────────────────────────────────
//
// ORDER MATTERS: every static GET path below must stay ABOVE the dynamic
// `/:id` route (and above any future `/:something` route). Express matches
// layers in registration order, so if `/:id` is registered first it swallows
// `/liked`, `/following`, `/bookmarked`, `/me`, … and `param('id').isMongoId()`
// rejects them with a 400 VALIDATION_ERROR ("Invalid post ID") — a failure that
// is independent of the pagination query params and easily mistaken for a
// pagination bug. `posts/tests/posts-feed-pagination.test.ts` guards this ordering
// by asserting against the compiled route table.
router.get('/', validate(feedQuerySchema), observeHomeBytes('posts'), postController.getFeed);

router.get('/me/insights', rateLimit('creator-insights', 12, 60), creatorInsights);
router.get('/me/publications', validate(feedQuerySchema), async (req, res) => {
  const data = await publicationHistory(new Types.ObjectId((req as any).user.id), req.query);
  res.set('Cache-Control', 'private,no-store').json({ success: true, data });
});
router.get('/me', validate(feedQuerySchema), postController.getMyPosts);
router.get('/bookmarked', validate(feedQuerySchema), postController.getBookmarkedPosts);
router.get('/liked', validate(feedQuerySchema), postController.getLikedPosts);
router.get('/liked/:ownerId', validate([param('ownerId').isMongoId(), query('cursor').optional().isMongoId(), ...feedQuerySchema]), async (req, res) => {
  const data = await postService.getLikedVideos(String(req.params.ownerId), (req as any).user.id, req.query);
  res.set('Cache-Control', 'private,no-store').json({ success: true, data });
});
router.get('/following', validate(feedQuerySchema), postController.getFollowingFeed);
router.get('/friends', validate(feedQuerySchema), postController.getFriendsFeed);
router.get('/text-templates', postController.getTextTemplates);

router.get('/global/:type', validate([...globalFeedParamSchema, ...feedQuerySchema]), observeHomeBytes('posts'), postController.getGlobalFeed);

// Check reads and interactions before either a write or a receipt. Owners may
// still cancel an unpublished post. Repost undo is also allowed after revocation.
router.param('id', async (req, _res, next, id) => {
  if (/^[a-f\d]{24}$/i.test(id) && !(req.method === 'DELETE' && ['/:id', '/:id/repost'].includes(req.route?.path))
      && !['/:id/repost', '/:id/download', '/:id/status', '/:id/upload', '/:id/retry'].includes(req.route?.path)) {
    await requireVisiblePost((req as any).user.id, id);
  }
  next();
});

router.post('/:id/retry', rateLimit('retry-publication', 12, 60), validate(postIdParamSchema), async (req, res) => {
  const data = await retryPublication(new Types.ObjectId((req as any).user.id), String(req.params.id));
  res.json({ success: true, data });
});
router.delete('/:id/upload', validate(postIdParamSchema), async (req, res) => {
  const result = await Post.updateOne({
    _id: req.params.id, user: (req as any).user.id, isDeleted: false,
    mediaProcessingStatus: { $in: ['queued', 'processing', 'failed'] },
  }, { $set: { isDeleted: true } });
  // Cancellation can never remove a post that won the ready transition.
  const cancelled = result.modifiedCount === 1;
  const alreadyCancelled = !cancelled && !!await Post.exists({
    _id: req.params.id, user: (req as any).user.id, isDeleted: true,
  });
  res.json({ success: true, data: { cancelled, alreadyCancelled } });
});
router.get('/:id/download', validate(postIdParamSchema), async (req, res) => {
  const data = await authorizeDownload(String(req.params.id), (req as any).user.id);
  res.set('Cache-Control', 'private,no-store').json({ success: true, data });
});
router.get('/:id/status', validate(postIdParamSchema), async (req, res) => {
  const data = await postService.getUploadStatus(String(req.params.id), (req as any).user.id);
  res.set('Cache-Control', 'private,no-store');
  if (req.query.version === data.version) { res.sendStatus(204); return; }
  res.json({ success: true, data });
});
const pageCursor = () => query('before').optional().isInt({ min: 1, max: 1000000 });
router.get('/:id', validate([...postIdParamSchema, query('commentLimit').optional().isInt({ min: 0, max: 30 }),
  pageCursor()]), postController.getPost);
router.get('/:id/comments/:cId/replies', validate([...commentParamSchema, pageCursor()]), async (req, res) => {
  const result = await postService.getPost(String(req.params.id), new Types.ObjectId((req as any).user.id), {
    commentId: String(req.params.cId), limit: 1, before: req.query.before ? Number(req.query.before) : undefined,
  });
  const comment = result.comments[0];
  res.json({ success: true, data: { replies: comment?.replies ?? [], nextReplyCursor: comment?.nextReplyCursor ?? null } });
});

router.post('/:id/view', validate([...postIdParamSchema, ...recordViewSchema]), postController.incrementViews);

router.get('/:id/comments/allowed', validate(postIdParamSchema), postController.checkCommentsAllowed);

// ── Create / Update / Delete post ─────────────────────────────────────────────
router.post('/', postUpload.array('files', 10), validate(createPostSchema), postController.createPost);

const multipart = '/uploads/multipart/:key';
router.post(multipart, async (req, res) => {
  const data = await startUpload(new Types.ObjectId((req as any).user.id), String(req.params.key), req.body ?? {});
  res.set('Cache-Control', 'private,no-store').json({ success: true, data });
});
router.post(multipart + '/part', async (req, res) => {
  const { generation, number, checksum } = req.body ?? {};
  const data = await grantPart(new Types.ObjectId((req as any).user.id), String(req.params.key), generation, number, checksum);
  res.set('Cache-Control', 'private,no-store').json({ success: true, data });
});
router.post(multipart + '/complete', validate(createPostSchema), async (req, res) => {
  const { generation, ...input } = req.body;
  const post = await postService.completeMultipart(new Types.ObjectId((req as any).user.id), String(req.params.key), generation, input);
  res.status(201).json({ success: true, data: { post } });
});
router.delete(multipart, async (req, res) => {
  const data = await cancelUpload(new Types.ObjectId((req as any).user.id), String(req.params.key));
  res.json({ success: true, data });
});

router.post('/uploads/signed-url', validate(signedUploadSchema), postController.createSignedUpload);
router.post('/uploads/complete', validate(completeSignedUploadSchema), postController.completeSignedUpload);

router.patch('/:id', validate([...postIdParamSchema, ...updatePostSchema]), postController.updatePost);

router.delete('/:id', validate(postIdParamSchema), postController.deletePost);

// ── Like / Unlike post ─────────────────────────────────────────────────────────
router.post('/:id/like',    validate(postIdParamSchema), postController.likePost);
router.delete('/:id/like',  validate(postIdParamSchema), postController.unlikePost);

// Reposts are idempotent and retain the original post identity.
router.post('/:id/repost', validate(postIdParamSchema), postController.repost);
router.delete('/:id/repost', validate(postIdParamSchema), postController.repost);

// ── Bookmark / Unbookmark ──────────────────────────────────────────────────────
router.post('/:id/bookmark',   validate(postIdParamSchema), postController.bookmarkPost);
router.delete('/:id/bookmark', validate(postIdParamSchema), postController.unbookmarkPost);

// ── Not Interested ─────────────────────────────────────────────────────────────
router.post('/:id/not-interested', validate(postIdParamSchema), postController.notInterested);

// ── Report ─────────────────────────────────────────────────────────────────────
router.post('/:id/report', validate([...postIdParamSchema, ...createReportSchema]), postController.reportPost);

// ── Comments ───────────────────────────────────────────────────────────────────
router.post('/:id/comments', validate([...postIdParamSchema, ...createCommentSchema]), postController.addComment);

router.post(
  '/:id/comments/:cId',
  validate([...commentParamSchema, ...createReplySchema]),
  postController.addReply
);

router.delete(
  '/:id/comments/:cId',
  validate(commentParamSchema),
  postController.deleteComment
);

// ── Like / Unlike comment ──────────────────────────────────────────────────────
router.post(
  '/:id/comments/:cId/like',
  validate(commentParamSchema),
  postController.likeComment
);
router.delete(
  '/:id/comments/:cId/like',
  validate(commentParamSchema),
  postController.unlikeComment
);

// ── Like / Unlike reply ────────────────────────────────────────────────────────
router.post(
  '/:id/comments/:cId/replies/:rId/like',
  validate(replyParamSchema),
  postController.likeReply
);
router.delete(
  '/:id/comments/:cId/replies/:rId/like',
  validate(replyParamSchema),
  postController.unlikeReply
);

export default router;
