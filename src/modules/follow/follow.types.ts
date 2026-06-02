export interface FollowQueryDto {
  page?: number;
  limit?: number;
}

export interface FollowStats {
  followersCount: number;
  followingCount: number;
  likesCount: number;
}
