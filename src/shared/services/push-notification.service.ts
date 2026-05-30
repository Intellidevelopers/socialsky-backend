import logger from '../logger';

let Expo: any;
let expo: any;

const getExpoInstance = async () => {
  if (!expo) {
    try {
      const sdk = await import('expo-server-sdk');
      if (sdk.Expo) {
        Expo = sdk.Expo;
      } else if ((sdk as any).default?.Expo) {
        Expo = (sdk as any).default.Expo;
      } else if (typeof (sdk as any).default === 'function') {
        Expo = (sdk as any).default;
      }
      if (!Expo || typeof Expo !== 'function') {
        throw new Error('Could not find Expo class in expo-server-sdk');
      }
      expo = new Expo();
      logger.info('Expo SDK initialized successfully');
    } catch (error) {
      logger.error('Failed to initialize Expo SDK:', error);
      throw error;
    }
  }
  return { expo, Expo };
};

export class PushNotificationService {
  static async sendPushNotification(
    pushToken: string,
    title: string,
    body: string,
    data?: object
  ): Promise<void> {
    try {
      logger.info(`Sending push notification to: ${pushToken}`);
      const { expo, Expo } = await getExpoInstance();

      if (!Expo.isExpoPushToken(pushToken)) {
        logger.error(`Invalid Expo push token: ${pushToken}`);
        return;
      }

      const messages = [
        {
          to: pushToken,
          sound: 'default' as const,
          title,
          body,
          data: data ?? {},
          priority: 'high' as const,
          channelId: 'default', // required on Android
        },
      ];

      const chunks = expo.chunkPushNotifications(messages);

      for (const chunk of chunks) {
        const tickets = await expo.sendPushNotificationsAsync(chunk);
        logger.info('Tickets:', JSON.stringify(tickets, null, 2));

        // ── Check receipts after a short delay ──
        const receiptIds = tickets
          .filter((t: any) => t.status === 'ok' && t.id)
          .map((t: any) => t.id);

        if (receiptIds.length === 0) {
          // Log any errors from tickets directly
          tickets.forEach((t: any) => {
            if (t.status === 'error') {
              logger.error(`Ticket error — ${t.details?.error}: ${t.message}`);
            }
          });
          continue;
        }

        // Wait 3s then check receipts (Expo processes them async)
        setTimeout(async () => {
          try {
            const receiptChunks = expo.chunkPushNotificationReceiptIds(receiptIds);
            for (const chunk of receiptChunks) {
              const receipts = await expo.getPushNotificationReceiptsAsync(chunk);
              logger.info('Receipts:', JSON.stringify(receipts, null, 2));

              for (const [id, receipt] of Object.entries(receipts) as any) {
                if (receipt.status === 'error') {
                  logger.error(
                    `Receipt error for ${id} — ${receipt.details?.error}: ${receipt.message}`
                  );
                  // DeviceNotRegistered means the token is stale — remove it
                  if (receipt.details?.error === 'DeviceNotRegistered') {
                    logger.warn(`Token ${pushToken} is no longer registered — should be removed`);
                  }
                }
              }
            }
          } catch (err) {
            logger.error('Error fetching receipts:', err);
          }
        }, 3000);
      }
    } catch (error) {
      logger.error('Error in sendPushNotification:', error);
    }
  }
}