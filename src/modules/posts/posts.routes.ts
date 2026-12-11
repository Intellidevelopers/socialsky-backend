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

import rankingRoutes from '../ranking/ranking.routes';

const router = Router();

// All post routes require authentication
router.use(authenticate);

// ── Ranking Routes (TikTok-Style Home Feeds) ──────────────────────────────────
router.use('/ranking', rankingRoutes);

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
router.get('/', validate(feedQuerySchema), postController.getFeed);

router.get('/me', validate(feedQuerySchema), postController.getMyPosts);
router.get('/bookmarked', validate(feedQuerySchema), postController.getBookmarkedPosts);
router.get('/liked', validate(feedQuerySchema), postController.getLikedPosts);
router.get('/following', validate(feedQuerySchema), postController.getFollowingFeed);
router.get('/friends', validate(feedQuerySchema), postController.getFriendsFeed);
router.get('/text-templates', postController.getTextTemplates);

router.get('/global/:type', validate([...globalFeedParamSchema, ...feedQuerySchema]), postController.getGlobalFeed);

router.get('/:id', validate(postIdParamSchema), postController.getPost);

router.post('/:id/view', validate([...postIdParamSchema, ...recordViewSchema]), postController.incrementViews);

router.get('/:id/comments/allowed', validate(postIdParamSchema), postController.checkCommentsAllowed);

// ── Create / Update / Delete post ─────────────────────────────────────────────
router.post('/', postUpload.array('files', 10), validate(createPostSchema), postController.createPost);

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
