import nodemailer from 'nodemailer';
import { env } from '../../config/env';
import logger from '../logger';

export class EmailService {
  private static transporter = nodemailer.createTransport({
    host: env.SMTP.HOST,
    port: env.SMTP.PORT,
    secure: env.SMTP.PORT === 465, // true for 465, false for other ports
    auth: {
      user: env.SMTP.USER,
      pass: env.SMTP.PASS,
    },
  });

  /**
   * Send OTP Email
   */
  static async sendOTPEmail(email: string, otp: string): Promise<void> {
    try {
      const mailOptions = {
        from: env.SMTP.FROM,
        to: email,
        subject: 'SocialSky - Your Verification Code',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
            <h2 style="color: #333;">Welcome to SocialSky!</h2>
            <p>To verify your account, please use the following 4-digit verification code:</p>
            <div style="font-size: 32px; font-weight: bold; color: #007bff; letter-spacing: 5px; text-align: center; padding: 20px; background: #f9f9f9; border-radius: 5px; margin: 20px 0;">
              ${otp}
            </div>
            <p>This code will expire in 10 minutes.</p>
            <p>If you didn't request this, you can safely ignore this email.</p>
            <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
            <p style="font-size: 12px; color: #777;">&copy; 2026 SocialSky Inc.</p>
          </div>
        `,
      };

      await this.transporter.sendMail(mailOptions);
      logger.info(`OTP email sent to ${email}`);
    } catch (error) {
      logger.error('Error sending OTP email:', error);
      throw new Error('Could not send verification email');
    }
  }

  /**
   * Send Password Reset OTP Email
   */
  static async sendPasswordResetOTPEmail(email: string, otp: string): Promise<void> {
    try {
      const mailOptions = {
        from: env.SMTP.FROM,
        to: email,
        subject: 'SocialSky - Password Reset Verification Code',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
            <h2 style="color: #333;">Password Reset Request</h2>
            <p>You requested to reset your password. Please use the following 4-digit verification code:</p>
            <div style="font-size: 32px; font-weight: bold; color: #d9534f; letter-spacing: 5px; text-align: center; padding: 20px; background: #f9f9f9; border-radius: 5px; margin: 20px 0;">
              ${otp}
            </div>
            <p>This code will expire in 10 minutes.</p>
            <p>If you didn't request this, please secure your account.</p>
            <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
            <p style="font-size: 12px; color: #777;">&copy; 2026 SocialSky Inc.</p>
          </div>
        `,
      };

      await this.transporter.sendMail(mailOptions);
      logger.info(`Password reset OTP email sent to ${email}`);
    } catch (error) {
      logger.error('Error sending password reset OTP email:', error);
      throw new Error('Could not send password reset OTP email');
    }
  }

  /**
   * Send Welcome Email
   */
  static async sendWelcomeEmail(email: string, fullName: string): Promise<void> {
    try {
      const mailOptions = {
        from: env.SMTP.FROM,
        to: email,
        subject: 'Welcome to SocialSky!',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
            <h2 style="color: #333;">Welcome, ${fullName}!</h2>
            <p>Your profile is all set. We're excited to have you in the SocialSky community!</p>
            <p>Start exploring reels, stories, and connect with your friends today.</p>
            <div style="text-align: center; margin: 30px 0;">
              <a href="${env.FRONTEND_URL}" style="background-color: #007bff; color: white; padding: 12px 24px; text-decoration: none; border-radius: 5px; font-weight: bold;">Start Exploring</a>
            </div>
            <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
            <p style="font-size: 12px; color: #777;">&copy; 2026 SocialSky Inc.</p>
          </div>
        `,
      };

      await this.transporter.sendMail(mailOptions);
      logger.info(`Welcome email sent to ${email}`);
    } catch (error) {
      logger.error('Error sending welcome email:', error);
    }
  }

  /**
   * Send Login Alert Email
   */
  static async sendLoginAlertEmail(email: string, deviceDetails: string): Promise<void> {
    try {
      const mailOptions = {
        from: env.SMTP.FROM,
        to: email,
        subject: 'SocialSky - New Login Detected',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
            <h2 style="color: #d9534f;">Security Alert: New Login</h2>
            <p>A new login was detected on your SocialSky account.</p>
            <div style="background: #f9f9f9; padding: 15px; border-radius: 5px; margin: 20px 0;">
              <strong>Time:</strong> ${new Date().toLocaleString()}<br>
              <strong>Device:</strong> ${deviceDetails}
            </div>
            <p>If this was you, you can safely ignore this email. If not, please reset your password immediately.</p>
            <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
            <p style="font-size: 12px; color: #777;">&copy; 2026 SocialSky Inc.</p>
          </div>
        `,
      };

      await this.transporter.sendMail(mailOptions);
      logger.info(`Login alert email sent to ${email}`);
    } catch (error) {
      logger.error('Error sending login alert email:', error);
    }
  }

  /**
   * Send Two-Factor Authentication Code Email
   */
  static async sendTwoFactorEmailCode(email: string, otp: string): Promise<void> {
    try {
      const mailOptions = {
        from: env.SMTP.FROM,
        to: email,
        subject: 'SocialSky - Two-Factor Authentication Code',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
            <h2 style="color: #333;">Two-Factor Authentication Code</h2>
            <p>Use the following code to set up email-based 2FA:</p>
            <div style="font-size: 32px; font-weight: bold; color: #007bff; letter-spacing: 5px; text-align: center; padding: 20px; background: #f9f9f9; border-radius: 5px; margin: 20px 0;">
              ${otp}
            </div>
            <p>This code will expire in 10 minutes.</p>
            <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
            <p style="font-size: 12px; color: #777;">&copy; 2026 SocialSky Inc.</p>
          </div>
        `,
      };

      await this.transporter.sendMail(mailOptions);
      logger.info(`Two-factor email code sent to ${email}`);
    } catch (error) {
      logger.error('Error sending two-factor email code:', error);
      throw new Error('Could not send two-factor authentication email');
    }
  }
}
