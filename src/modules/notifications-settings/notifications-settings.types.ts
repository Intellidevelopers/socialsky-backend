import { z } from 'zod';

export const UpdateNotificationsSettingsSchema = z.object({
  pauseAll: z.boolean().optional(),
  likes: z.boolean().optional(),
  comments: z.boolean().optional(),
  mentions: z.boolean().optional(),
  newFollowers: z.boolean().optional(),
  directMessages: z.boolean().optional(),
});

export type UpdateNotificationsSettingsDTO = z.infer<typeof UpdateNotificationsSettingsSchema>;
