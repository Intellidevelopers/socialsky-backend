import { Router } from 'express';
import { followController } from './follow.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import {
  followUserSchema,
  unfollowUserSchema,
  userIdParamSchema,
  followQuerySchema,
} from './follow.validation';

const router = Router();

// All follow routes require authentication
router.use(authenticate);

// ── Follow / Unfollow ────────────────────────────────────────────────────────
router.post('/:followingId', validate(followUserSchema), followController.follow);
router.delete('/:followingId', validate(unfollowUserSchema), followController.unfollow);

// ── Stats ────────────────────────────────────────────────────────────────────
router.get('/stats', followController.getStats);
router.get('/stats/:userId', validate(userIdParamSchema), followController.getStats);

// ── List Followers / Following (My) ──────────────────────────────────────────
router.get('/followers/me', validate(followQuerySchema), followController.getMyFollowers);
router.get('/following/me', validate(followQuerySchema), followController.getMyFollowing);

// ── List Followers / Following (Public) ──────────────────────────────────────
router.get('/:userId/followers', validate([...userIdParamSchema, ...followQuerySchema]), followController.getUserFollowers);
router.get('/:userId/following', validate([...userIdParamSchema, ...followQuerySchema]), followController.getUserFollowing);

export default router;
