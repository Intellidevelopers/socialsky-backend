import { redisClient } from '../../config/redis';
import logger from '../logger';

export class OTPService {
  private static readonly OTP_EXPIRY = 600; // 10 minutes

  /**
   * Generate a 4-digit OTP
   */
  static generateOTP(): string {
    return Math.floor(1000 + Math.random() * 9000).toString();
  }

  /**
   * Store OTP in Redis
   */
  static async storeOTP(email: string, otp: string): Promise<void> {
    try {
      await redisClient.set(`otp:${email}`, otp, {
        EX: this.OTP_EXPIRY,
      });
    } catch (error) {
      logger.error('Error storing OTP in Redis:', error);
      throw new Error('Could not store OTP');
    }
  }

  /**
   * Verify OTP from Redis
   */
  static async verifyOTP(email: string, otp: string): Promise<boolean> {
    try {
      const storedOTP = await redisClient.get(`otp:${email}`);
      if (storedOTP === otp) {
        await redisClient.del(`otp:${email}`);
        return true;
      }
      return false;
    } catch (error) {
      logger.error('Error verifying OTP in Redis:', error);
      throw new Error('Could not verify OTP');
    }
  }
}
