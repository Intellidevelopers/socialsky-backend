import { body, query, param } from 'express-validator';

export const followUserSchema = [
  param('followingId').isMongoId().withMessage('Invalid user ID'),
];

export const unfollowUserSchema = [
  param('followingId').isMongoId().withMessage('Invalid user ID'),
];

export const userIdParamSchema = [
  param('userId').isMongoId().withMessage('Invalid user ID'),
];

export const followQuerySchema = [
  query('page').optional().isInt({ min: 1 }).toInt().default(1),
  query('limit').optional().isInt({ min: 1, max: 50 }).toInt().default(10),
];
