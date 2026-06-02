export interface CreateStoryDto {
  type: 'image' | 'video' | 'text';
  text?: string;
  backgroundGradient?: string[];
  textColor?: string;
  duration?: number;
}

export interface StoryQueryDto {
  page?: number;
  limit?: number;
}
