import mongoose, { Schema } from 'mongoose';
import { IReply, IComment, IPost } from './posts.interface';
import { normalizeSearchText } from '../../shared/search/search-normalize';

// ── Reply Schema ──────────────────────────────────────────────────────────────
const ReplySchema = new Schema<IReply>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    likes: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    mentionedUser: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    replyId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    hashtags: { type: [String], default: [] },
    mentions: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
  },
  { timestamps: true }
);

// ── Comment Schema ────────────────────────────────────────────────────────────
const CommentSchema = new Schema<IComment>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    likes: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    replies: [ReplySchema],
    isDeleted: {
      type: Boolean,
      default: false,
    },
    hashtags: { type: [String], default: [] },
    mentions: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
  },
  { timestamps: true }
);

// ── Post Schema ───────────────────────────────────────────────────────────────
const PostSchema = new Schema<IPost>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    // Content
    text: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    searchText: {
      type: String,
      default: '',
    },
    hashtags: { type: [String], default: [] },
    mentions: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },

    // Media
    mediaType: {
      type: String,
      enum: ['image', 'video', 'text'],
      required: true,
    },
    mediaUrl: {
      type: String,
      default: null,
    },
    mediaThumbnail: {
      // For videos: auto-generated thumbnail URL
      type: String,
      default: null,
    },
    mediaDuration: {
      // Video duration in seconds
      type: Number,
      default: null,
    },
    originalMediaUrl: {
      type: String,
      default: null,
    },
    media: [
      {
        url: { type: String, required: true },
        thumbnail: { type: String, default: null },
        duration: { type: Number, default: null },
        playbackUrl: { type: String, default: null },
        storageKey: { type: String, default: null },
        playbackKey: { type: String, default: null },
        processingStatus: {
          type: String,
          enum: ['none', 'queued', 'processing', 'ready', 'failed'],
          default: 'none',
        },
        variants: [
          {
            resolution: { type: String, required: true },
            bandwidth: { type: Number, required: true },
            url: { type: String, required: true },
          },
        ],
        thumbnails: {
          small: { type: String, default: null },
          medium: { type: String, default: null },
          large: { type: String, default: null },
        },
        originalUrl: { type: String, default: null },
      },
    ],
    playbackUrl: {
      type: String,
      default: null,
      index: true,
    },
    submissionKey: { type: String, select: false },
    submissionHash: { type: String, select: false },
    processingDeadlineAt: Date,
    manualRetryAt: Date,
    publicationNotifiedAt: { type: Date, select: false },
    mediaProcessingStatus: {
      type: String,
      enum: ['none', 'queued', 'processing', 'ready', 'failed'],
      default: 'none',
      index: true,
    },
    mediaRetryCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    storageKey: {
      type: String,
      default: null,
    },
    playbackKey: {
      type: String,
      default: null,
    },
    mediaVariants: [
      {
        resolution: { type: String, required: true },
        bandwidth: { type: Number, required: true },
        url: { type: String, required: true },
      },
    ],
    thumbnails: {
      small: { type: String, default: null },
      medium: { type: String, default: null },
      large: { type: String, default: null },
    },
    previewUrl: {
      type: String,
      default: null,
    },

    // Reel flag — default true for all newly published Home content (Text, Image, Video)
    isReel: {
      type: Boolean,
      default: true,
      index: true,
    },

    // Sound / Audio Track
    sound: {
      type: Schema.Types.ObjectId,
      ref: 'Sound',
      default: null,
      index: true,
    },
    videoEdit: {
      type: new Schema({ startMs: Number, endMs: Number, coverMs: Number }, { _id: false }),
      default: undefined,
    },
    audioSettings: {
      originalAudioVolume: { type: Number, default: 1 },
      soundVolume: { type: Number, default: 1 },
    },

    // In-Content Text Overlays (TikTok-Style visual placement)
    textOverlays: [
      {
        text: { type: String, required: true },
        startTime: { type: Number, default: 0 },
        endTime: { type: Number, default: 0 },
        x: { type: Number, required: true }, // Normalized 0..1
        y: { type: Number, required: true }, // Normalized 0..1
        font: { type: String, default: 'default' },
        fontSize: { type: Number, default: 32 },
        fontWeight: { type: String, default: 'bold' },
        color: { type: String, default: '#FFFFFF' },
        background: { type: String, default: null },
        alignment: { type: String, enum: ['left', 'center', 'right'], default: 'center' },
        rotation: { type: Number, default: 0 },
        animation: { type: String, default: null },
      },
    ],

    // Visual Text Post Template ID
    textTemplateId: {
      type: String,
      default: null,
    },
    // Versioned, renderer-safe text-card configuration. Kept alongside the
    // template id so existing text posts continue to render with defaults.
    textStyle: { type: Schema.Types.Mixed, default: null },

    // Visibility: matches PostScreen dropdown (public / friends / private)
    visibility: {
      type: String,
      enum: ['public', 'friends', 'private'],
      default: 'public',
      index: true,
    },

    // Settings
    allowComments: {
      type: Boolean,
      default: true,
    },
    background: {
      type: String,
      default: null,
    },

    // Engagement
    likes: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    bookmarks: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    reposts: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    notInterestedBy: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    views: {
      type: Number,
      default: 0,
    },
    totalWatchTimeSeconds: {
      type: Number,
      default: 0,
      index: true,
    },
    completedViews: {
      type: Number,
      default: 0,
    },
    sharesCount: {
      type: Number,
      default: 0,
    },
    viewedBy: [
      {
        userId: {
          type: Schema.Types.ObjectId,
          ref: 'User',
          required: true,
        },
        viewedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
    comments: [CommentSchema],

    // Soft delete
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// ── Virtuals ──────────────────────────────────────────────────────────────────
PostSchema.virtual('likesCount').get(function () {
  return (this.likes || []).length;
});

PostSchema.virtual('commentsCount').get(function () {
  return (this.comments || []).filter((c) => !c.isDeleted).length;
});

PostSchema.virtual('thumbnail').get(function () {
  // Try mediaThumbnail first
  if (this.mediaThumbnail) {
    return this.mediaThumbnail;
  }
  // Try thumbnails.medium
  if (this.thumbnails && this.thumbnails.medium) {
    return this.thumbnails.medium;
  }
  // Try first media item
  if (this.media && this.media.length > 0) {
    const firstMedia = this.media[0];
    if (firstMedia.thumbnail) {
      return firstMedia.thumbnail;
    }
    if (firstMedia.url) {
      return firstMedia.url;
    }
  }
  // Try mediaUrl
  if (this.mediaUrl) {
    return this.mediaUrl;
  }
  return null;
});

// ── Compound indexes for feed & ranking queries ───────────────────────────────
PostSchema.pre('validate', function () {
  this.searchText = normalizeSearchText(this.text);
});

// Feed, detail, and ranking consumers all need the same sound playback contract.
// Populate the safe playback metadata rather than leaking uploader ownership.
PostSchema.pre(/^find/, function () {
  // Mongoose exposes a union of query hook types here; all find queries support
  // populate, but the generic signatures are not mutually callable in TS 6.
  (this as any).populate('sound', '_id title artist audioUrl coverUrl duration source');
});

PostSchema.index({ likes: 1, isDeleted: 1, _id: -1 });
PostSchema.index({ bookmarks: 1, isDeleted: 1, _id: -1 });
PostSchema.index({ sound: 1, isDeleted: 1, _id: -1 });
PostSchema.index({ user: 1, isDeleted: 1, _id: -1 });
PostSchema.index({ user: 1, createdAt: -1 });
PostSchema.index({ user: 1, submissionKey: 1 }, {
  name: 'post_submission_once', unique: true, partialFilterExpression: { submissionKey: { $type: 'string' } },
});
PostSchema.index({ mediaProcessingStatus: 1, processingDeadlineAt: 1 });
PostSchema.index({ reposts: 1, visibility: 1, isDeleted: 1, createdAt: -1 });
PostSchema.index({ user: 1, isDeleted: 1, visibility: 1, mediaProcessingStatus: 1, createdAt: -1 });
PostSchema.index({ isDeleted: 1, visibility: 1, mediaProcessingStatus: 1, createdAt: -1 });
PostSchema.index({ isDeleted: 1, visibility: 1, mediaProcessingStatus: 1, views: -1, _id: -1 });
PostSchema.index({ hashtags: 1, isDeleted: 1, visibility: 1, createdAt: -1 });
PostSchema.index({ hashtags: 1, isDeleted: 1, visibility: 1, mediaProcessingStatus: 1, views: -1, _id: -1 });
PostSchema.index({ isDeleted: 1, visibility: 1, createdAt: -1 });
PostSchema.index({ searchText: 'text', hashtags: 'text' }, { name: 'post_text_search' });

const Post = mongoose.model<IPost>('Post', PostSchema);
export default Post;
