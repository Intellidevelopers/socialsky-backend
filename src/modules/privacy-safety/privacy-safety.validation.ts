import { body } from 'express-validator';

export const blockUserSchema = [
  body('targetUserId').optional().isMongoId().withMessage('Target user ID must be a valid MongoDB ObjectID'),
  body('userId').optional().isMongoId().withMessage('User ID must be a valid MongoDB ObjectID'),
  body().custom((value) => {
    if (!value.targetUserId && !value.userId) {
      throw new Error('Either targetUserId or userId is required');
    }
    return true;
  })
];

export const unblockUserSchema = [
  body('targetUserId').optional().isMongoId().withMessage('Target user ID must be a valid MongoDB ObjectID'),
  body('userId').optional().isMongoId().withMessage('User ID must be a valid MongoDB ObjectID'),
  body().custom((value) => {
    if (!value.targetUserId && !value.userId) {
      throw new Error('Either targetUserId or userId is required');
    }
    return true;
  })
];
