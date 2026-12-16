import { NotFoundError, ValidationError } from '../../shared/errors/app-error';
import { User } from '../auth/auth.schema';
import { defaults, levels, speeds } from './media-settings.schema';

type Key = keyof typeof defaults;
const path = (key: Key) =>
  (key === 'autoCaptions' || key === 'muteOnOpen' ? 'contentPreferences.' : 'mediaPreferences.') + key;

const projection = { mediaPreferences: 1, 'contentPreferences.autoCaptions': 1, 'contentPreferences.muteOnOpen': 1 };

function updates(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) {
    throw new ValidationError('Choose at least one media preference');
  }
  const changes: Record<string, boolean | number> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!Object.prototype.hasOwnProperty.call(defaults, key) ||
        (key === 'playbackRate' ? !speeds.includes(value) :
          key === 'musicVolume' ? !levels.includes(value) : typeof value !== 'boolean')) {
      throw new ValidationError('Invalid media preference');
    }
    changes[path(key as Key)] = value;
  }
  return changes;
}

// Reuse the existing mute and caption fields so both settings screens agree.
// Partial updates never overwrite an unrelated preference or require a migration.
export async function mediaSettings(userId: string, request?: { body: unknown }) {
  const owner = { _id: userId, deletedAt: null, suspendedAt: null };
  const doc = request
    ? await User.findOneAndUpdate(owner, { $set: updates(request.body) },
      { projection, returnDocument: 'after', runValidators: true }).lean()
    : await User.findOne(owner, projection).lean();
  if (!doc) throw new NotFoundError('Account unavailable');
  const media = doc.mediaPreferences;
  return {
    playbackRate: media?.playbackRate ?? defaults.playbackRate,
    musicVolume: media?.musicVolume ?? defaults.musicVolume,
    playPostMusic: media?.playPostMusic ?? defaults.playPostMusic,
    highContrast: media?.highContrast ?? defaults.highContrast,
    largeText: media?.largeText ?? defaults.largeText,
    dataSaver: media?.dataSaver ?? defaults.dataSaver,
    autoCaptions: doc.contentPreferences?.autoCaptions ?? defaults.autoCaptions,
    muteOnOpen: doc.contentPreferences?.muteOnOpen ?? defaults.muteOnOpen,
  };
}
