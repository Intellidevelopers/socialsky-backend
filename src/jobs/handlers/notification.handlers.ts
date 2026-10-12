import { sendPushNotification } from '../../shared/services/push-notification.service';
import { JobHandler, PushNotificationPayload } from '../types/job.types';

export const handleSendPushNotification: JobHandler = async (job) => {
  const payload = job.payload as PushNotificationPayload;
  await sendPushNotification(payload.pushTokens, payload.title, payload.body, payload.data);
};
