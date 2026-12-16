import { Schema } from 'mongoose';

export const speeds = [0.75, 1, 1.25, 1.5, 2] as const;
export const levels = [0.25, 0.5, 0.75, 1] as const;

export interface MediaPreferences {
  playbackRate: typeof speeds[number];
  musicVolume: typeof levels[number];
  playPostMusic: boolean;
  highContrast: boolean;
  largeText: boolean;
  dataSaver: boolean;
}

export const mediaPreferencesSchema = new Schema<MediaPreferences>({
  playbackRate: { type: Number, enum: speeds },
  musicVolume: { type: Number, enum: levels },
  playPostMusic: Boolean,
  highContrast: Boolean,
  largeText: Boolean,
  dataSaver: Boolean,
}, { _id: false });

export const defaults = {
  playbackRate: 1, musicVolume: 1, playPostMusic: true,
  highContrast: false, largeText: false, dataSaver: false,
  autoCaptions: true, muteOnOpen: false,
} satisfies MediaPreferences & { autoCaptions: boolean; muteOnOpen: boolean };
