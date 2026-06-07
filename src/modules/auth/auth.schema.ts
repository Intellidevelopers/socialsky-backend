import mongoose, { Schema } from 'mongoose';
import bcrypt from 'bcrypt';
import { IUser } from './auth.interface';

const SALT_ROUNDS = 10;

const userSchema = new Schema<IUser>(
  {
    fullName: { type: String, default: null },
    username: { type: String, unique: true, sparse: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    isEmailVerified: { type: Boolean, default: false },
    pushToken: { type: String, default: null },
    profilePhoto: { type: String, default: null },
    coverImage: { type: String, default: null },
    bio: { type: String, default: null },
    location: {
      country: { type: String, default: null },
      state: { type: String, default: null },
      city: { type: String, default: null },
    },
    link1: { type: String, default: null },
    link2: { type: String, default: null },
    interests: { type: [String], default: [] },
    storyNotificationsFrom: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);

// Pre-save hook to hash password
userSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  try {
    const salt = await bcrypt.genSalt(SALT_ROUNDS);
    this.password = await bcrypt.hash(this.password, salt);
  } catch (error: any) {
    throw error;
  }
});

export const User = mongoose.model<IUser>('User', userSchema);
