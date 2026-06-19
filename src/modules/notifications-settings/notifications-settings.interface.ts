import { INotificationsSettings } from '../auth/auth.interface';

export interface INotificationsSettingsService {
  getNotificationsSettings(userId: string): Promise<{ settings: INotificationsSettings }>;
  updateNotificationsSettings(userId: string, settings: Partial<INotificationsSettings>): Promise<{ settings: INotificationsSettings }>;
}
