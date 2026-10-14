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
  const user = await User.findById(userId);
  if (!user) return false;
  
  const deviceToRemove = user.devices.find(d => d._id.toString() === deviceId || d.deviceId === deviceId);
  
  // Never remove first device
  if (deviceToRemove?.isFirstDevice) {
    return false;
  }

  const result = await User.updateOne(
    { _id: userId },
    { 
      $pull: { devices: { _id: new Types.ObjectId(deviceId), isFirstDevice: { $ne: true } } }
    }
  );
  return result.modifiedCount > 0;
};

export const logoutAllDevices = async (userId: string, excludeDeviceId?: string): Promise<boolean> => {
  const user = await User.findById(userId);
  if (!user) return false;
  
  const filter: any = { isFirstDevice: { $ne: true } };
  if (excludeDeviceId) {
    filter._id = { $ne: new Types.ObjectId(excludeDeviceId) };
  }
  
  const result = await User.updateOne(
    { _id: userId },
    { 
      $pull: { devices: filter }
    }
  );
  return result.modifiedCount > 0;
};

export const addDevice = async (userId: string, device: Omit<IDevice, '_id'>, markAsCurrent: boolean = false): Promise<IDevice> => {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  // Check if device already exists by deviceId
  let existingDevice = device.deviceId ? user.devices.find(d => d.deviceId === device.deviceId) : null;
  
  if (existingDevice) {
    const now = new Date();
    await User.updateOne(
      { _id: user._id, 'devices._id': existingDevice._id },
      {
        $set: {
          'devices.$.lastActive': now,
          'devices.$.isCurrent': true,
          'devices.$.userAgent': device.userAgent || null,
          'devices.$.ipAddress': device.ipAddress || null,
          'devices.$.location': device.location || null,
        },
      }
    );

    return {
      ...(existingDevice.toObject ? existingDevice.toObject() : existingDevice),
      lastActive: now,
      isCurrent: true,
      userAgent: device.userAgent || null,
      ipAddress: device.ipAddress || null,
      location: device.location || null,
    } as IDevice;
  }

  // Add new device
  const isFirstDevice = user.devices.length === 0;
  const newDevice: IDevice = {
    ...device,
    _id: new Types.ObjectId(),
    isCurrent: markAsCurrent || isFirstDevice,
    isFirstDevice,
    isActivated: isFirstDevice, // First device is auto-activated
  };

  // Do not call user.save() here. Some legacy users stored the profile location
  // as an empty string, while the current schema stores location as an object.
  // A whole-document save attempts to write location.city into that string and
  // prevents otherwise valid logins. Updating only devices is migration-safe.
  await User.updateOne(
    { _id: user._id },
    { $push: { devices: newDevice } }
  );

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

export const activateDevice = async (userId: string, deviceId: string): Promise<IDevice | null> => {
  const user = await User.findById(userId);
  if (!user) return null;
  
  const device = user.devices.find(d => d._id.toString() === deviceId || d.deviceId === deviceId);
  if (!device) return null;
  
  await User.updateOne(
    { _id: user._id, 'devices._id': device._id },
    { $set: { 'devices.$.isActivated': true } }
  );
  return {
    ...(device.toObject ? device.toObject() : device),
    isActivated: true,
  } as IDevice;
};
