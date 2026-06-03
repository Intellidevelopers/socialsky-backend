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
    media: [
      {
        url: { type: String, required: true },
        thumbnail: { type: String, default: null },
        duration: { type: Number, default: null },
      },
    ],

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
    views: {
      type: Number,
      default: 0,
    },
    viewedBy: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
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
  return this.likes.length;
});

PostSchema.virtual('commentsCount').get(function () {
  return this.comments.filter((c) => !c.isDeleted).length;
});

// ── Compound indexes for feed queries ─────────────────────────────────────────
PostSchema.index({ user: 1, createdAt: -1 });
PostSchema.index({ isReel: 1, visibility: 1, createdAt: -1 });
PostSchema.index({ isDeleted: 1, visibility: 1, createdAt: -1 });

const Post = mongoose.model<IPost>('Post', PostSchema);
export default Post;