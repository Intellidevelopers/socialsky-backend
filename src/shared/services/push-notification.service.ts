import logger from '../logger';

let Expo: any;
let expo: any;

/**
 * Dynamically import Expo SDK to handle ESM/CJS compatibility
 */
const getExpoInstance = async () => {
  if (!expo) {
    try {
      const sdk = await import('expo-server-sdk');
      
      // Try to find the Expo class in common export locations
      if (sdk.Expo) {
        Expo = sdk.Expo;
      } else if ((sdk as any).default?.Expo) {
        Expo = (sdk as any).default.Expo;
      } else if (typeof (sdk as any).default === 'function') {
        Expo = (sdk as any).default;
      }
      
      if (!Expo || typeof Expo !== 'function') {
        logger.error('Expo class not found in sdk:', sdk);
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
  /**
   * Send a push notification to a specific user
   */
  static async sendPushNotification(pushToken: string, title: string, body: string, data?: object): Promise<void> {
    try {
      logger.info(`Attempting to send push notification to token: ${pushToken}`);
      const { expo, Expo } = await getExpoInstance();

      if (!Expo.isExpoPushToken(pushToken)) {
        logger.error(`Push token ${pushToken} is not a valid Expo push token`);
        return;
      }

      const messages = [
        {
          to: pushToken,
          sound: 'default' as const,
          title,
          body,
          data,
          priority: 'high',
        },
      ];

      const chunks = expo.chunkPushNotifications(messages);
      logger.info(`Sending ${messages.length} messages in ${chunks.length} chunks`);
      
      for (const chunk of chunks) {
        const ticketChunk = await expo.sendPushNotificationsAsync(chunk);
        logger.info('Push notification tickets received:', ticketChunk);
      }
    } catch (error) {
      logger.error('Error in sendPushNotification service:', error);
    }
  }
}
