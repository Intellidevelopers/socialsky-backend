import * as DeviceManagementRepository from './device-management.repository';
import { AddDeviceDTO } from './device-management.types';

export const getDevices = async (userId: string) => {
  const devices = await DeviceManagementRepository.getDevices(userId);
  return { devices };
};

export const logoutDevice = async (userId: string, deviceId: string) => {
  const success = await DeviceManagementRepository.logoutDevice(userId, deviceId);
  return { success };
};

export const logoutAllDevices = async (userId: string, excludeCurrent: boolean = true) => {
  // Get all devices first to find the current one to exclude
  const devices = await DeviceManagementRepository.getDevices(userId);
  const currentDevice = devices.find(d => d.isCurrent);
  
  const excludeDeviceId = excludeCurrent && currentDevice ? currentDevice._id.toString() : undefined;
  
  const success = await DeviceManagementRepository.logoutAllDevices(userId, excludeDeviceId);
  return { success };
};

export const addDevice = async (userId: string, deviceData: AddDeviceDTO) => {
  const device = await DeviceManagementRepository.addDevice(userId, {
    ...deviceData,
    lastActive: new Date(),
    isCurrent: false // This will be overridden by the repository
    ,
    isActivated: false,
    isFirstDevice: false
  }, true);
  return { device };
};

export const activateDevice = async (userId: string, deviceId: string) => {
  const device = await DeviceManagementRepository.activateDevice(userId, deviceId);
  if (!device) {
    throw new Error('Device not found');
  }
  return { device };
};
