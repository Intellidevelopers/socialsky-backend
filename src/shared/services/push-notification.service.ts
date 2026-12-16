import { queueService } from '../queues/queue.service';

type PushPayload = Record<string, unknown>;

// Preserve the existing caller API. All paths now get the same durable retry
// policy, audience recheck and receipt tracking as notification events.
export async function sendPushNotification(
  pushTokens: string | string[],
  title: string,
  body: string,
  data: PushPayload = {}
): Promise<void> {
  await queueService.enqueuePushNotification({
    pushTokens: Array.isArray(pushTokens) ? pushTokens : [pushTokens],
    title, body, data,
  });
}

export class PushNotificationService {
  static send = sendPushNotification;
}
