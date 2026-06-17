import { User } from '../auth/auth.schema';
import { IDevice } from '../auth/auth.interface';
import { Types } from 'mongoose';

export const getDevices = async (userId: string): Promise<IDevice[]> => {
  const user = await User.findById(userId);
  return user?.devices || [];
};

export const logoutDevice = async (userId: string, deviceId: string): Promise<boolean> => {
  const result = await User.updateOne(
    { _id: userId },
    { $pull: { devices: { _id: new Types.ObjectId(deviceId) } } }
  );
  return result.modifiedCount > 0;
};

export const logoutAllDevices = async (userId: string, excludeDeviceId?: string): Promise<boolean> => {
  const user = await User.findById(userId);
  if (!user) return false;
  
  const filter: any = {};
  if (excludeDeviceId) {
    filter._id = { $ne: new Types.ObjectId(excludeDeviceId) };
  }
  
  const result = await User.updateOne(
    { _id: userId },
    { $pull: { devices: filter } }
  );
  return result.modifiedCount > 0;
};

export const addDevice = async (userId: string, device: Omit<IDevice, '_id'>): Promise<IDevice> => {
  const user = await User.findByIdAndUpdate(
    userId,
    { $push: { devices: { ...device, _id: new Types.ObjectId() } } },
    { returnDocument: 'after' }
  );
  if (!user) {
    throw new Error('User not found');
  }
  return user.devices[user.devices.length - 1];
};

export const updateDeviceActivity = async (userId: string, deviceId: string): Promise<IDevice | null> => {
  const user = await User.findOneAndUpdate(
    { _id: userId, 'devices._id': new Types.ObjectId(deviceId) },
    { $set: { 'devices.$.lastActive': new Date() } },
    { returnDocument: 'after' }
  );
  if (!user) return null;
  return user.devices.find(d => d._id.toString() === deviceId) || null;
};
