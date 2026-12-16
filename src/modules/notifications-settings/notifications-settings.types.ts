import { z } from 'zod';

export const UpdateNotificationsSettingsSchema = z.object({
  bookmarks: z.boolean().optional(),
  creatorUpdates: z.boolean().optional(),
  liveUpdates: z.boolean().optional(),
  profileViews: z.boolean().optional(),
  pauseAll: z.boolean().optional(),
  likes: z.boolean().optional(),
  comments: z.boolean().optional(),
  mentions: z.boolean().optional(),
  newFollowers: z.boolean().optional(),
  directMessages: z.boolean().optional(),
}).strict().refine(data => Object.keys(data).length > 0);

export type UpdateNotificationsSettingsDTO = z.infer<typeof UpdateNotificationsSettingsSchema>;
