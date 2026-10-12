export interface StartLiveDto {
  title: string;
  description?: string;
  category?: string;
  thumbnail?: string;
  isRecorded?: boolean;
}

export interface LiveQueryDto {
  page?: string | number;
  limit?: string | number;
  search?: string;
  category?: string;
  sort?: 'trending' | 'viewed' | 'newest';
}

export interface LiveTokenResponse {
  streamId: string;
  roomName: string;
  token: string;
  status: 'live';
}

export interface LiveLeaderboardEntry {
  userId: string;
  coins: number;
  rank: number;
}

export interface LiveStateSnapshot {
  viewerCount: number;
  peakViewerCount: number;
  totalLikes: number;
  totalCoins: number;
}
