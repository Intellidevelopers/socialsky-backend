import { User } from '../auth/auth.schema';
import { IDevice } from '../auth/auth.interface';
import { Types } from 'mongoose';

export const getDevices = async (userId: string, currentDeviceId?: string): Promise<IDevice[]> => {
  const user = await User.findById(userId);
  if (!user) return [];

  // Convert devices to plain objects
  const devices = user.devices.map(d => d.toObject ? d.toObject() : d);
  
  // Find or set current device
  let currentDevice: IDevice | undefined;
  
  // Filter devices to find current one
  if (currentDeviceId) {
    currentDevice = devices.find(d => d._id.toString() === currentDeviceId || d.deviceId === currentDeviceId);
  }
  
  // If no current device found, pick first one with isCurrent: true
  if (!currentDevice) {
    currentDevice = devices.find(d => d.isCurrent);
  }
  
  // If still no, pick first device
  if (!currentDevice && devices.length > 0) {
    currentDevice = devices[0];
  }
  
  // Normalize isCurrent flags: set only the current device's isCurrent to true
  const normalizedDevices = devices.map(d => ({
    ...d,
    isCurrent: currentDevice?._id.toString() === d._id.toString()
  }));
  
  // Sort: current device first, then others by lastActive descending
  return normalizedDevices.sort((a, b) => {
    if (a.isCurrent) return -1;
    if (b.isCurrent) return 1;
    return new Date(b.lastActive).getTime() - new Date(a.lastActive).getTime();
  });
};

export const logoutDevice = async (userId: string, deviceId: string): Promise<boolean> => {
  const result = await User.updateOne(
    { _id: userId },
    { 
      $pull: { devices: { _id: new Types.ObjectId(deviceId) } },
      $inc: { tokenVersion: 1 } 
    }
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
    { 
      $pull: { devices: filter },
      $inc: { tokenVersion: 1 } 
    }
  );
  return result.modifiedCount > 0;
};

export const addDevice = async (userId: string, device: Omit<IDevice, '_id'>, markAsCurrent: boolean = false): Promise<IDevice> => {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  // Add new device without changing existing isCurrent statuses
  const newDevice = {
    ...device,
    _id: new Types.ObjectId(),
    isCurrent: markAsCurrent || user.devices.length === 0, // Mark as current if specified or it's first device
  };
  user.devices.push(newDevice);
  
  await user.save();
  return newDevice;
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
