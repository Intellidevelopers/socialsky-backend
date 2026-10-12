import mongoose, { Schema } from 'mongoose';

type OtpType = 'auth' | 'password' | '2fa-email' | 'login-2fa';

type OtpRecord = {
  email: string;
  type: OtpType;
  otp: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const OTP_EXPIRY = 10 * 60;

const OtpSchema = new Schema<OtpRecord>(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    type: { type: String, required: true, enum: ['auth', 'password', '2fa-email', 'login-2fa'] },
    otp: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

OtpSchema.index({ email: 1, type: 1 }, { unique: true });
OtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const OtpModel = mongoose.models.Otp || mongoose.model<OtpRecord>('Otp', OtpSchema);

export class OTPService {
  /**
   * Generate a 6-digit OTP
   */
  static generateOTP(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  /**
   * Store OTP in MongoDB with a TTL index.
   */
  static async storeOTP(email: string, otp: string, type: OtpType = 'auth'): Promise<void> {
    await OtpModel.updateOne(
      { email: email.toLowerCase(), type },
      {
        $set: {
          email: email.toLowerCase(),
          type,
          otp,
          expiresAt: new Date(Date.now() + OTP_EXPIRY * 1000),
        },
      },
      { upsert: true }
    );
  }

  /**
   * Verify OTP from MongoDB.
   */
  static async verifyOTP(
    email: string,
    otp: string,
    type: OtpType = 'auth',
    deleteAfter: boolean = true
  ): Promise<boolean> {
    const query = {
      email: email.toLowerCase(),
      type,
      otp,
      expiresAt: { $gt: new Date() },
    };

    const record = deleteAfter
      ? await OtpModel.findOneAndDelete(query).lean()
      : await OtpModel.findOne(query).lean();

    return Boolean(record);
  }
}
