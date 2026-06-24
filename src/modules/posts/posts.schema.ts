import mongoose, { Schema } from 'mongoose';
import { IReply, IComment, IPost } from './posts.interface';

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
    mediaProcessingStatus: {
      type: String,
      enum: ['none', 'queued', 'processing', 'ready', 'failed'],
      default: 'none',
      index: true,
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

    // Reel flag — set when user toggles "Reel" in PostScreen
    // Only valid when mediaType === 'video' && mediaDuration <= 300
    isReel: {
      type: Boolean,
      default: false,
      index: true,
    },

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
          expires: '7d', // TTL: expire after 7 days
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

// ── Compound indexes for feed queries ─────────────────────────────────────────
PostSchema.index({ user: 1, createdAt: -1 });
PostSchema.index({ isReel: 1, visibility: 1, createdAt: -1 });
PostSchema.index({ isReel: 1, visibility: 1, views: -1, createdAt: -1 });
PostSchema.index({ isDeleted: 1, visibility: 1, createdAt: -1 });

const Post = mongoose.model<IPost>('Post', PostSchema);
export default Post;
