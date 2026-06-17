import { IDevice } from '../auth/auth.interface';

export interface IDeviceManagementRepository {
  getDevices(userId: string): Promise<IDevice[]>;
  logoutDevice(userId: string, deviceId: string): Promise<boolean>;
  logoutAllDevices(userId: string, excludeDeviceId?: string): Promise<boolean>;
  addDevice(userId: string, device: Omit<IDevice, '_id'>): Promise<IDevice>;
  updateDeviceActivity(userId: string, deviceId: string): Promise<IDevice | null>;
}
